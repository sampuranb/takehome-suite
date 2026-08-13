"""Environment-driven Django settings for the pricing calculator."""

import os
from pathlib import Path
from urllib.parse import urlsplit

import dj_database_url
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent


def required_environment(name: str) -> str:
    """Return a non-empty environment value or fail before Django starts."""
    value = os.environ.get(name, "").strip()
    if not value:
        raise ImproperlyConfigured(f"Missing required environment variable: {name}")
    return value


def boolean_environment(name: str, *, default: bool) -> bool:
    """Parse an explicit boolean without silently accepting misspellings."""
    value = os.environ.get(name)
    if value is None:
        return default

    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise ImproperlyConfigured(f"{name} must be a boolean value, not {value!r}")


def list_environment(name: str, *, required: bool = False) -> list[str]:
    """Parse a comma-separated setting, discarding only empty segments."""
    values = [value.strip() for value in os.environ.get(name, "").split(",") if value.strip()]
    if required and not values:
        raise ImproperlyConfigured(
            f"Missing required environment variable: {name} (use a comma-separated list)"
        )
    return values


def nonnegative_integer_environment(name: str, *, default: int) -> int:
    """Parse a non-negative integer with a configuration-specific error."""
    value = os.environ.get(name, str(default)).strip()
    try:
        parsed = int(value)
    except ValueError as error:
        raise ImproperlyConfigured(f"{name} must be a non-negative integer") from error
    if parsed < 0:
        raise ImproperlyConfigured(f"{name} must be a non-negative integer")
    return parsed


def trusted_origins_environment() -> list[str]:
    """Validate optional CSRF origins at startup instead of on the first request."""
    origins = list_environment("DJANGO_CSRF_TRUSTED_ORIGINS")
    invalid = [
        origin
        for origin in origins
        if urlsplit(origin).scheme not in {"http", "https"} or not urlsplit(origin).netloc
    ]
    if invalid:
        raise ImproperlyConfigured(
            "DJANGO_CSRF_TRUSTED_ORIGINS entries must be absolute http(s) origins: "
            + ", ".join(invalid)
        )
    return origins


SECRET_KEY = required_environment("DJANGO_SECRET_KEY")
if len(SECRET_KEY) < 32:
    raise ImproperlyConfigured("DJANGO_SECRET_KEY must contain at least 32 characters")

DEBUG = boolean_environment("DJANGO_DEBUG", default=False)
ALLOWED_HOSTS = list_environment("DJANGO_ALLOWED_HOSTS", required=True)
CSRF_TRUSTED_ORIGINS = trusted_origins_environment()

database_url = required_environment("DATABASE_URL")
try:
    default_database = dj_database_url.parse(
        database_url,
        # Django persistent connections are thread-local and must stay disabled
        # under ASGI. Use an external or psycopg connection pool when needed.
        conn_max_age=0,
    )
except ValueError as error:
    raise ImproperlyConfigured(f"DATABASE_URL is invalid: {error}") from error

if default_database["ENGINE"] != "django.db.backends.postgresql":
    raise ImproperlyConfigured("DATABASE_URL must use a PostgreSQL scheme")

DATABASES = {"default": default_database}

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django_htmx",
    "template_partials",
    "pricing",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    *([] if DEBUG else ["whitenoise.middleware.WhiteNoiseMiddleware"]),
    "django.middleware.common.CommonMiddleware",
    "django_htmx.middleware.HtmxMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    }
]

MESSAGE_STORAGE = "django.contrib.messages.storage.cookie.CookieStorage"

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {
        "BACKEND": (
            "django.contrib.staticfiles.storage.StaticFilesStorage"
            if DEBUG
            else "whitenoise.storage.CompressedManifestStaticFilesStorage"
        ),
    },
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
SECURE_SSL_REDIRECT = boolean_environment("DJANGO_SECURE_SSL_REDIRECT", default=False)
SECURE_HSTS_SECONDS = nonnegative_integer_environment("DJANGO_SECURE_HSTS_SECONDS", default=0)
SECURE_HSTS_INCLUDE_SUBDOMAINS = boolean_environment(
    "DJANGO_SECURE_HSTS_INCLUDE_SUBDOMAINS", default=False
)
SECURE_HSTS_PRELOAD = boolean_environment("DJANGO_SECURE_HSTS_PRELOAD", default=False)
CSRF_COOKIE_SECURE = boolean_environment("DJANGO_CSRF_COOKIE_SECURE", default=not DEBUG)
X_FRAME_OPTIONS = "DENY"

if boolean_environment("DJANGO_TRUST_PROXY_HEADERS", default=False):
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
