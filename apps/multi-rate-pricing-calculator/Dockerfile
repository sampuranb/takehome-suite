# syntax=docker/dockerfile:1.7
FROM ghcr.io/astral-sh/uv:0.9.18 AS uv

FROM python:3.14.2-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PATH="/app/.venv/bin:$PATH"

COPY --from=uv /uv /usr/local/bin/uv

WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY . .

RUN addgroup --system --gid 10001 app \
    && adduser --system --uid 10001 --ingroup app --home /app app \
    && mkdir -p /app/staticfiles \
    && chown -R app:app /app

USER app

RUN DJANGO_SECRET_KEY='image-build-only-secret-key-value-0123456789abcdef' \
    DATABASE_URL='postgresql://build:build@127.0.0.1:5432/build' \
    DJANGO_ALLOWED_HOSTS='localhost' \
    DJANGO_DEBUG=false \
    BETTER_AUTH_URL='http://127.0.0.1:3005' \
    python manage.py collectstatic --noinput

EXPOSE 8000

CMD ["python", "-m", "gunicorn", "config.asgi:application", "--bind", "0.0.0.0:8000", "--workers", "2", "--worker-class", "uvicorn_worker.UvicornWorker", "--access-logfile", "-", "--error-logfile", "-"]
