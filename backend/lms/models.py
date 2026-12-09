"""Модель данных платформы.

Главные связи:
  Ученик —(Enrollment)→ Курс, у зачисления есть группа, преподаватель и срок доступа.
  Преподаватель видит только учеников, у которых он указан в зачислении
  (или является преподавателем группы зачисления).
  Работа ученика (Submission) хранит все версии (SubmissionVersion) и все проверки (Review).
"""
from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.utils import timezone


class StaffRole(models.Model):
    name = models.CharField('название роли', max_length=120)
    name_key = models.CharField(max_length=360, unique=True, editable=False)
    crm_access = models.JSONField('доступ к разделам')

    def save(self, *args, **kwargs):
        self.name = ' '.join(self.name.split())
        self.name_key = self.name.lower()
        super().save(*args, **kwargs)


class User(AbstractUser):
    class Role(models.TextChoices):
        SUPERADMIN = 'superadmin', 'Суперадминистратор'
        ADMIN = 'admin', 'Администратор'
        EMPLOYEE = 'employee', 'Сотрудник'
        TEACHER = 'teacher', 'Преподаватель'
        STUDENT = 'student', 'Ученик'
        PARENT = 'parent', 'Родитель'

    role = models.CharField('роль', max_length=20, choices=Role.choices, default=Role.STUDENT)
    crm_access = models.JSONField('права сотрудника CRM', default=dict, blank=True)
    staff_role = models.ForeignKey(StaffRole, null=True, blank=True, on_delete=models.PROTECT)
    avatar = models.FileField(upload_to='staff-avatars', blank=True)
    job_title = models.CharField('должность', max_length=120, blank=True)
    middle_name = models.CharField('отчество', max_length=150, blank=True)
    phone = models.CharField('телефон', max_length=30, blank=True)
    birth_date = models.DateField('дата рождения', null=True, blank=True)
    # Отдельное разрешение из п. 5 ТЗ: преподаватель видит финансы только если его включили
    can_view_finance = models.BooleanField('доступ к финансам', default=False)

    def save(self, *args, **kwargs):
        # Владелец, созданный командой createsuperuser, сразу получает роль суперадминистратора
        if self.is_superuser and self.role == self.Role.STUDENT:
            self.role = self.Role.SUPERADMIN
        super().save(*args, **kwargs)

    @property
    def effective_crm_access(self):
        return self.staff_role.crm_access if self.staff_role_id else self.crm_access

    @property
    def is_manager(self):
        """Администратор центра или собственник."""
        return self.role in (self.Role.ADMIN, self.Role.SUPERADMIN)

    @property
    def cabinet(self):
        return 'manage' if self.is_manager or self.role == self.Role.EMPLOYEE else self.role

    @property
    def full_name(self):
        return ' '.join(p for p in (self.last_name, self.first_name, self.middle_name) if p) or self.username

    @property
    def short_name(self):
        return ' '.join(p for p in (self.first_name, self.last_name) if p) or self.username


class CabinetTourVisit(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='tour_visits')
    cabinet = models.CharField(max_length=20)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['user', 'cabinet'], name='unique_cabinet_tour_visit')]


class StudyGroup(models.Model):
    name = models.CharField('название', max_length=100, unique=True)
    teacher = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL,
                                related_name='taught_groups', limit_choices_to={'role': 'teacher'})
    archived = models.BooleanField('в архиве', default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class Course(models.Model):
    class Access(models.TextChoices):
        ALL = 'all', 'Все уроки сразу'
        SEQUENTIAL = 'sequential', 'Последовательно'
        SCHEDULE = 'schedule', 'По расписанию'

    class Status(models.TextChoices):
        DRAFT = 'draft', 'Черновик'
        PUBLISHED = 'published', 'Опубликован'
        ARCHIVED = 'archived', 'В архиве'

    direction = models.CharField('направление', max_length=150, blank=True)
    title = models.CharField('название', max_length=200)
    description = models.TextField('описание', blank=True)
    # Стоимость меняет только администрация (п. 3 и 5 ТЗ). Договор фиксирует цену на дату заключения.
    price = models.DecimalField('стоимость, ₽', max_digits=12, decimal_places=2, default=0)
    access_mode = models.CharField('открытие уроков', max_length=20, choices=Access.choices, default=Access.ALL)
    status = models.CharField('статус', max_length=20, choices=Status.choices, default=Status.DRAFT)
    # Номер опубликованной версии. Растёт при каждой публикации.
    version = models.PositiveIntegerField('версия', default=0)
    published_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.title


class Module(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='modules')
    title = models.CharField('название', max_length=200)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ['order', 'id']


class Lesson(models.Model):
    """Урок. Уроки с результатами учеников не удаляются, а архивируются (is_archived),
    поэтому новая публикация курса не уничтожает историю учеников (п. 8 ТЗ)."""
    module = models.ForeignKey(Module, on_delete=models.CASCADE, related_name='lessons')
    title = models.CharField('название', max_length=200)
    order = models.PositiveIntegerField(default=0)
    body = models.TextField('текст урока', blank=True)
    video_url = models.URLField('ссылка на видео (mp4/HLS)', max_length=500, blank=True)
    video_duration = models.PositiveIntegerField('длительность видео, сек', default=0)
    opens_at = models.DateTimeField('открывается (режим «по расписанию»)', null=True, blank=True)
    is_archived = models.BooleanField('в архиве', default=False)

    class Meta:
        ordering = ['order', 'id']

    @property
    def course(self):
        return self.module.course


class Assignment(models.Model):
    """Практическое или домашнее задание к уроку."""
    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE, related_name='assignments')
    title = models.CharField('название', max_length=200)
    description = models.TextField('что сделать', blank=True)
    max_score = models.PositiveSmallIntegerField('максимальная оценка', default=5)
    due_days = models.PositiveSmallIntegerField('срок, дней от зачисления', null=True, blank=True)
    is_archived = models.BooleanField(default=False)

    class Meta:
        ordering = ['id']


class Enrollment(models.Model):
    class Status(models.TextChoices):
        ACTIVE = 'active', 'Обучается'
        SUSPENDED = 'suspended', 'Доступ приостановлен'
        FINISHED = 'finished', 'Завершил'

    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='enrollments')
    course = models.ForeignKey(Course, on_delete=models.PROTECT, related_name='enrollments')
    group = models.ForeignKey(StudyGroup, null=True, blank=True, on_delete=models.SET_NULL, related_name='enrollments')
    teacher = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='teaching_enrollments')
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    access_from = models.DateTimeField(default=timezone.now)
    access_until = models.DateTimeField(null=True, blank=True)
    course_version = models.PositiveIntegerField('версия курса при зачислении', default=0)
    created_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['student', 'course'], name='uniq_enrollment')]

    @property
    def effective_teacher(self):
        if self.teacher_id:
            return self.teacher
        return self.group.teacher if self.group_id else None

    def is_open(self, now=None):
        now = now or timezone.now()
        return (self.status == self.Status.ACTIVE and self.access_from <= now
                and (self.access_until is None or now < self.access_until))


class LessonProgress(models.Model):
    """Просмотр урока. Место остановки и фактически просмотренные отрезки хранятся раздельно:
    перемотка в конец меняет position, но не добавляет просмотренных секунд."""
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='lesson_progress')
    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE, related_name='progress')
    position = models.FloatField('место остановки, сек', default=0)
    watched_ranges = models.JSONField('просмотренные отрезки', default=list)
    watched_seconds = models.FloatField(default=0)
    completed_at = models.DateTimeField(null=True, blank=True)
    first_opened_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['student', 'lesson'], name='uniq_progress')]

    def add_segments(self, segments, duration=0):
        """Объединяет новые отрезки [начало, конец] с уже просмотренными."""
        clean = []
        for seg in segments or []:
            try:
                a, b = float(seg[0]), float(seg[1])
            except (TypeError, ValueError, IndexError):
                continue
            if duration:
                a, b = max(0.0, min(a, duration)), max(0.0, min(b, duration))
            # Один отрезок не может быть длиннее 60 с: клиент отправляет данные чаще
            if 0 <= a < b and b - a <= 65:
                clean.append([a, b])
        merged = []
        for a, b in sorted(list(self.watched_ranges) + clean):
            if merged and a <= merged[-1][1] + 1:
                merged[-1][1] = max(merged[-1][1], b)
            else:
                merged.append([a, b])
        self.watched_ranges = [[round(a, 1), round(b, 1)] for a, b in merged]
        self.watched_seconds = round(sum(b - a for a, b in merged), 1)


class Submission(models.Model):
    """Работа ученика по заданию. Статусы — из п. 11 ТЗ."""
    class Status(models.TextChoices):
        NOT_STARTED = 'not_started', 'Не начато'
        IN_PROGRESS = 'in_progress', 'Выполняется'
        SUBMITTED = 'submitted', 'Отправлено'
        REVIEWING = 'reviewing', 'На проверке'
        NEEDS_WORK = 'needs_work', 'Требуется доработка'
        ACCEPTED = 'accepted', 'Принято'
        REJECTED = 'rejected', 'Не принято'

    assignment = models.ForeignKey(Assignment, on_delete=models.PROTECT, related_name='submissions')
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='submissions')
    enrollment = models.ForeignKey(Enrollment, on_delete=models.PROTECT, related_name='submissions')
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.NOT_STARTED)
    draft_text = models.TextField(blank=True)
    score = models.PositiveSmallIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['assignment', 'student'], name='uniq_submission')]
        ordering = ['-updated_at']

    # Ученик может отправить новую версию только в этих статусах
    CAN_SUBMIT = {Status.NOT_STARTED, Status.IN_PROGRESS, Status.NEEDS_WORK}


class SubmissionVersion(models.Model):
    submission = models.ForeignKey(Submission, on_delete=models.CASCADE, related_name='versions')
    number = models.PositiveIntegerField()
    text = models.TextField(blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ['number']
        constraints = [models.UniqueConstraint(fields=['submission', 'number'], name='uniq_version')]


def attachment_path(instance, filename):
    # Имя файла на диске не зависит от имени, которое прислал пользователь
    import uuid
    ext = filename.rsplit('.', 1)[-1].lower() if '.' in filename else 'bin'
    return f'submissions/{timezone.now():%Y/%m}/{uuid.uuid4().hex}.{ext}'


class Attachment(models.Model):
    version = models.ForeignKey(SubmissionVersion, on_delete=models.CASCADE, related_name='attachments')
    file = models.FileField(upload_to=attachment_path)
    original_name = models.CharField(max_length=255)
    size = models.PositiveBigIntegerField(default=0)
    content_type = models.CharField(max_length=100, blank=True)


class Review(models.Model):
    class Decision(models.TextChoices):
        ACCEPTED = 'accepted', 'Принято'
        NEEDS_WORK = 'needs_work', 'Требуется доработка'
        REJECTED = 'rejected', 'Не принято'

    version = models.ForeignKey(SubmissionVersion, on_delete=models.CASCADE, related_name='reviews')
    reviewer = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name='reviews')
    decision = models.CharField(max_length=20, choices=Decision.choices)
    score = models.PositiveSmallIntegerField(null=True, blank=True)
    comment = models.TextField(blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ['created_at']


class AuditLog(models.Model):
    """Журнал действий сотрудников (п. 3 и 21 ТЗ). Записи не редактируются через интерфейс."""
    actor = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name='+')
    action = models.CharField(max_length=100)
    object_type = models.CharField(max_length=50, blank=True)
    object_id = models.CharField(max_length=50, blank=True)
    details = models.JSONField(default=dict, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ['-created_at']


class BankQuestion(models.Model):
    author = models.ForeignKey(User, on_delete=models.CASCADE)
    question = models.JSONField()


class Quiz(models.Model):
    settings = models.JSONField(default=dict, blank=True)
    module = models.ForeignKey(Module, null=True, blank=True, on_delete=models.PROTECT)

    course = models.ForeignKey(Course, on_delete=models.PROTECT)
    author = models.ForeignKey(User, on_delete=models.PROTECT, related_name='authored_quizzes')
    title = models.CharField(max_length=200)
    questions = models.JSONField()
    pass_percent = models.PositiveSmallIntegerField()
    max_attempts = models.PositiveSmallIntegerField()


class QuizAttempt(models.Model):
    state = models.CharField(max_length=12, default='graded')
    deadline = models.DateTimeField(null=True, blank=True)
    paper = models.JSONField(default=list, blank=True)
    marks = models.JSONField(default=list, blank=True)

    quiz = models.ForeignKey(Quiz, on_delete=models.CASCADE, related_name='attempts')
    student = models.ForeignKey(User, on_delete=models.CASCADE)
    number = models.PositiveSmallIntegerField()
    answers = models.JSONField()
    correct_count = models.PositiveSmallIntegerField()
    passed = models.BooleanField()
    submitted_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['quiz', 'student', 'number'], name='uniq_student_quiz_attempt')]
