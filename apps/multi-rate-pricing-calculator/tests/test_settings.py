from django.conf import settings


def test_asgi_disables_thread_local_persistent_database_connections():
    assert settings.DATABASES["default"]["CONN_MAX_AGE"] == 0
