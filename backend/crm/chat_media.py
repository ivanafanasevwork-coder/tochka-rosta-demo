"""Private media for staff profiles and conversations."""
import io
import re
from pathlib import Path
from uuid import uuid4

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from django.http import Http404, FileResponse, HttpResponse, StreamingHttpResponse
from django.shortcuts import get_object_or_404
from django.utils.http import content_disposition_header
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from lms.models import User
from lms.views import validate_uploads
from .models import ChatAttachment

AUDIO = {'weba': 'audio/webm', 'oga': 'audio/ogg', 'm4a': 'audio/mp4'}
INLINE = {**AUDIO, 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp',
          'gif': 'image/gif', 'mp4': 'video/mp4', 'm4v': 'video/mp4', 'mov': 'video/quicktime', 'webm': 'video/webm'}


def avatar_version(user):
    return Path(user.avatar.name).stem if user.avatar else ''


def photo_content(upload):
    if not upload or upload.size > 10 * 1024**2:
        raise ValidationError('Выберите фото JPG, PNG или WebP до 10 МБ.')
    try:
        with Image.open(upload, formats=('JPEG', 'PNG', 'WEBP')) as image:
            if image.width * image.height > 36_000_000:
                raise ValidationError('Выберите изображение до 36 мегапикселей.')
            image = ImageOps.fit(ImageOps.exif_transpose(image).convert('RGB'), (384, 384), Image.Resampling.LANCZOS)
            output = io.BytesIO()
            image.save(output, 'JPEG', quality=88)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise ValidationError('Не удалось прочитать фото. Выберите JPG, PNG или WebP.')
    return ContentFile(output.getvalue(), name=uuid4().hex + '.jpg')


def remove_file(field):
    if field:
        field.storage.delete(field.name)


@api_view(['GET', 'POST', 'DELETE'])
def profile(request):
    from .chat import require_staff, staff_info
    require_staff(request)
    u = request.user
    if request.method != 'GET':
        photo = photo_content(request.FILES.get('photo')) if request.method == 'POST' else None
        new_file = None
        try:
            with transaction.atomic():
                u = User.objects.select_for_update().get(pk=u.pk)
                previous = u.avatar
                u.avatar = ''
                if photo:
                    u.avatar.save(photo.name, photo, save=False)
                    new_file = u.avatar
                u.save(update_fields=['avatar'])
                transaction.on_commit(lambda: remove_file(previous), robust=True)
        except Exception:
            remove_file(new_file)
            raise
    return Response({**staff_info(u), 'email': u.email, 'phone': u.phone})


def private(response):
    response['Cache-Control'] = 'private, no-store'
    response['X-Content-Type-Options'] = 'nosniff'
    response['Content-Security-Policy'] = "default-src 'none'; sandbox"
    return response


@api_view(['GET'])
def avatar(request, pk):
    from .chat import contacts, require_staff
    from .models import ChatMember
    require_staff(request)
    u = get_object_or_404(User.objects.exclude(avatar=''), pk=pk, is_active=True)
    shared = ChatMember.objects.filter(user=u, chat__chatmember__user=request.user).exists()
    if u.pk != request.user.pk and not shared and not contacts(request.user).filter(pk=u.pk).exists():
        raise Http404
    return private(FileResponse(u.avatar.open('rb'), content_type='image/jpeg'))


def validate_chat_files(files):
    validate_uploads(files, AUDIO)
    if any(not f.size for f in files):
        raise ValidationError('Пустой файл нельзя прикрепить.')
    if sum(f.size for f in files) > settings.UPLOAD_MAX_FILE_MB * 1024**2:
        raise ValidationError(f'В одном сообщении можно отправить до {settings.UPLOAD_MAX_FILE_MB} МБ.')


def save_attachment(msg, upload, written):
    name = upload.name.replace('\\', '/').rsplit('/', 1)[-1][:255]
    extension = Path(name).suffix.lower()
    mime = INLINE.get(extension.lstrip('.'), 'application/octet-stream')
    row = ChatAttachment(message=msg, name=name, size=upload.size, content_type=mime)
    row.file.save(uuid4().hex + extension, upload, save=False)
    written.append(row.file)
    row.save()


def attachment_json(row):
    kind = row.content_type.split('/')[0]
    return {'id': row.pk, 'name': row.name, 'size': row.size, 'kind': kind if kind in ('image', 'video', 'audio') else 'document'}


def byte_bounds(value, size):
    match = re.fullmatch(r'bytes=(\d*)-(\d*)', value)
    if not match or not any(match.groups()) or size <= 0 or len(value) > 100:
        return None
    first, last = match.groups()
    if not first:
        count = int(last)
        return (max(0, size-count), size-1) if count else None
    start = int(first)
    end = min(int(last), size-1) if last else size-1
    return (start, end) if start <= end < size else None


def part_stream(field, start, length):
    with field.open('rb') as source:
        source.seek(start)
        while length:
            chunk = source.read(min(65536, length))
            if not chunk:
                break
            yield chunk
            length -= len(chunk)


@api_view(['GET', 'HEAD'])
def attachment(request, pk):
    from .chat import require_staff
    require_staff(request)
    row = get_object_or_404(ChatAttachment, pk=pk, message__deleted=False, message__chat__members=request.user)
    download = request.query_params.get('download') == '1' or row.content_type == 'application/octet-stream'
    range_header = request.headers.get('Range')
    if range_header:
        bounds = byte_bounds(range_header, row.size)
        if bounds is None:
            resp = HttpResponse(status=416)
            resp['Content-Range'] = f'bytes */{row.size}'
            return private(resp)
        start, end = bounds
        resp = StreamingHttpResponse(part_stream(row.file, start, end-start+1) if request.method == 'GET' else (),
                                     status=206, content_type=row.content_type)
        resp['Content-Range'] = f'bytes {start}-{end}/{row.size}'
        resp['Content-Length'] = end-start+1
    elif request.method == 'HEAD':
        resp = HttpResponse(content_type=row.content_type)
        resp['Content-Length'] = row.size
    else:
        resp = FileResponse(row.file.open('rb'), content_type=row.content_type)
    resp['Content-Disposition'] = content_disposition_header(download, row.name)
    resp['Accept-Ranges'] = 'bytes'
    return private(resp)
