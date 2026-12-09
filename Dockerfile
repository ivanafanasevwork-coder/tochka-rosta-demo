FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY backend/requirements.txt backend/requirements-prod.txt backend/
RUN pip install --no-cache-dir -r backend/requirements-prod.txt
COPY backend backend
COPY frontend frontend
RUN useradd --create-home app && mkdir -p /app/media /app/staticfiles && chown -R app /app
USER app
WORKDIR /app/backend
RUN DJANGO_DEBUG=0 DJANGO_SECRET_KEY=build-only python manage.py collectstatic --noinput
EXPOSE 8000
CMD ["sh", "-c", "python manage.py migrate --noinput && gunicorn config.wsgi:application -b 0.0.0.0:8000 -w 4 --timeout 120"]
