"""Feature 3 contract tests for the Better Auth boundary."""

from __future__ import annotations

import json
from http.cookiejar import CookieJar

import httpx
import pytest
from django.conf import settings
from django.test import Client
from django.urls import reverse

from pricing.auth import BetterAuthBearerOrCookie, RejectAllCookiePolicy

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def auth_url(monkeypatch):
    monkeypatch.setenv("BETTER_AUTH_URL", "http://auth.test")


def install_transport(monkeypatch, handler):
    client = httpx.Client(
        base_url="http://auth.test",
        transport=httpx.MockTransport(handler),
        cookies=CookieJar(policy=RejectAllCookiePolicy()),
    )
    monkeypatch.setattr("pricing.auth.get_auth_client", lambda: client)
    return client


def json_response(status, data, *, headers=None):
    return httpx.Response(status, json=data, headers=headers)


def test_protected_home_redirects_when_session_is_null(monkeypatch):
    install_transport(monkeypatch, lambda request: json_response(200, None))

    response = Client().get(reverse("home"))

    assert response.status_code == 302
    assert response.url == "/auth?next=%2F"


def test_valid_session_maps_opaque_user_and_copies_every_refresh_cookie(monkeypatch):
    def handler(request):
        assert request.url.path == "/api/auth/get-session"
        return json_response(
            200,
            {
                "session": {"id": "session-1"},
                "user": {"id": "opaque-7", "email": "a@example.com", "name": "A"},
            },
            headers=[
                ("set-cookie", "better-auth.session_token=next; Path=/; HttpOnly; SameSite=Lax"),
                ("set-cookie", "better-auth.session_data=chunk; Path=/; HttpOnly; SameSite=Lax"),
            ],
        )

    install_transport(monkeypatch, handler)
    response = Client().get(reverse("home"), headers={"Cookie": "better-auth.session_token=old"})

    assert response.status_code == 200
    assert set(response.cookies) == {
        "better-auth.session_token",
        "better-auth.session_data",
        "csrftoken",
    }
    assert response.cookies["better-auth.session_token"].value == "next"


def test_sign_in_forwards_safe_payload_origin_and_cookie_without_leaking_password(monkeypatch):
    password = "secret-value-123"

    def handler(request):
        assert request.url.path == "/api/auth/sign-in/email"
        assert request.headers["origin"] == "http://testserver"
        assert request.headers["cookie"] == "tracking=browser-only"
        assert json.loads(request.content) == {"email": "user@example.com", "password": password}
        return json_response(
            200,
            {"user": {"id": "u1"}},
            headers={
                "set-cookie": "better-auth.session_token=signed; Path=/; HttpOnly; SameSite=Lax"
            },
        )

    install_transport(monkeypatch, handler)
    response = Client().post(
        reverse("sign-in"),
        {"email": "USER@example.com", "password": password, "next": "/"},
        headers={"Cookie": "tracking=browser-only"},
    )

    assert response.status_code == 302
    assert response.url == "/"
    assert password.encode() not in response.content
    assert response.cookies["better-auth.session_token"].value == "signed"


def test_unsafe_next_redirect_is_replaced(monkeypatch):
    install_transport(
        monkeypatch,
        lambda request: json_response(200, {"user": {"id": "u1"}}),
    )

    response = Client().post(
        reverse("sign-in"),
        {
            "email": "user@example.com",
            "password": "password123",
            "next": "https://evil.example/steal",
        },
    )

    assert response.status_code == 302
    assert response.url == "/"


def test_invalid_credentials_return_safe_generic_error(monkeypatch):
    install_transport(
        monkeypatch,
        lambda request: json_response(401, {"message": "database says raw detail"}),
    )

    response = Client().post(
        reverse("sign-in"),
        {"email": "user@example.com", "password": "password123"},
    )

    assert response.status_code == 400
    assert b"The email or password is incorrect." in response.content
    assert b"database says raw detail" not in response.content


def test_auth_outage_returns_503(monkeypatch):
    def handler(request):
        raise httpx.ConnectTimeout("offline", request=request)

    install_transport(monkeypatch, handler)
    response = Client().get(reverse("home"))

    assert response.status_code == 503
    assert b"Authentication is temporarily offline." in response.content


def test_csrf_and_hostile_origin_are_rejected_before_httpx(monkeypatch):
    calls = []
    install_transport(monkeypatch, lambda request: calls.append(request))
    client = Client(enforce_csrf_checks=True)

    missing = client.post(
        reverse("sign-in"),
        {"email": "user@example.com", "password": "password123"},
    )
    hostile = client.post(
        reverse("sign-in"),
        {"email": "user@example.com", "password": "password123"},
        headers={"Origin": "https://evil.example"},
    )

    assert missing.status_code == 403
    assert hostile.status_code == 403
    assert calls == []


def test_sign_out_preserves_expiration_cookie(monkeypatch):
    install_transport(
        monkeypatch,
        lambda request: json_response(
            200,
            {"success": True},
            headers={
                "set-cookie": (
                    "better-auth.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"
                )
            },
        ),
    )

    response = Client().post(reverse("sign-out"))

    assert response.status_code == 302
    assert response.cookies["better-auth.session_token"].value == ""
    assert response.cookies["better-auth.session_token"]["max-age"] == "0"


def test_ninja_compatible_callable_returns_user_or_none(monkeypatch):
    responses = iter(
        [
            json_response(
                200, {"session": {}, "user": {"id": "u1", "email": "u@example.com", "name": "User"}}
            ),
            json_response(200, None),
        ]
    )
    install_transport(monkeypatch, lambda request: next(responses))
    request_factory = __import__("django.test", fromlist=["RequestFactory"]).RequestFactory()
    authenticator = BetterAuthBearerOrCookie()

    assert authenticator(request_factory.get("/api")).id == "u1"
    assert authenticator(request_factory.get("/api")) is None


def test_shared_client_does_not_persist_user_cookies(monkeypatch):
    seen_cookies = []

    def handler(request):
        seen_cookies.append(request.headers.get("cookie"))
        return json_response(
            200,
            None,
            headers={"set-cookie": "better-auth.session_token=upstream; Path=/"},
        )

    client = httpx.Client(
        base_url="http://auth.test",
        transport=httpx.MockTransport(handler),
        cookies=CookieJar(policy=RejectAllCookiePolicy()),
    )
    monkeypatch.setattr("pricing.auth.get_auth_client", lambda: client)

    first_browser = Client()
    second_browser = Client()
    first_browser.get(reverse("home"), headers={"Cookie": "better-auth.session_token=user-a"})
    second_browser.get(reverse("home"))

    assert seen_cookies == ["better-auth.session_token=user-a", None]


def test_django_identity_and_sessions_remain_disabled():
    assert "django.contrib.auth" not in settings.INSTALLED_APPS
    assert "django.contrib.sessions" not in settings.INSTALLED_APPS
