"""Better Auth HTTP adapter and Django authentication boundaries."""

from __future__ import annotations

import atexit
import os
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from functools import wraps
from http.cookiejar import Cookie, CookieJar, DefaultCookiePolicy
from http.cookies import CookieError, SimpleCookie
from threading import Lock
from typing import ParamSpec, TypeVar, cast
from urllib.parse import urlencode

import httpx
from django.core.exceptions import ImproperlyConfigured
from django.http import HttpRequest, HttpResponse
from django.shortcuts import redirect, render
from ninja.security import APIKeyCookie

ViewParams = ParamSpec("ViewParams")
ResponseType = TypeVar("ResponseType", bound=HttpResponse)

SESSION_PATH = "/api/auth/get-session"
SIGN_UP_PATH = "/api/auth/sign-up/email"
SIGN_IN_PATH = "/api/auth/sign-in/email"
SIGN_OUT_PATH = "/api/auth/sign-out"


@dataclass(frozen=True, slots=True)
class AuthUser:
    """The only Better Auth identity fields application code may depend on."""

    id: str
    email: str
    name: str


@dataclass(frozen=True, slots=True)
class AuthExchange:
    """Sanitized upstream result plus cookies destined for this browser only."""

    status_code: int
    data: object
    set_cookie_headers: tuple[str, ...]


class Unauthenticated(Exception):
    """The request has no valid Better Auth session."""


class AuthServiceUnavailable(Exception):
    """Better Auth cannot currently provide a trustworthy answer."""


class AuthProtocolError(AuthServiceUnavailable):
    """Better Auth returned an unexpected successful response."""


class RejectAllCookiePolicy(DefaultCookiePolicy):
    """Prevent the process-wide HTTP client from retaining any user's cookie."""

    def set_ok(self, cookie: Cookie, request: object) -> bool:  # noqa: ARG002
        return False

    def return_ok(self, cookie: Cookie, request: object) -> bool:  # noqa: ARG002
        return False


_client: httpx.Client | None = None
_client_lock = Lock()


def _auth_base_url() -> str:
    value = os.environ.get("BETTER_AUTH_URL", "").strip().rstrip("/")
    try:
        parsed = httpx.URL(value)
    except httpx.InvalidURL as error:
        raise ImproperlyConfigured("BETTER_AUTH_URL must be an absolute HTTP(S) URL") from error
    if parsed.scheme not in {"http", "https"} or not parsed.host:
        raise ImproperlyConfigured("BETTER_AUTH_URL must be an absolute HTTP(S) URL")
    return value


def _build_auth_client() -> httpx.Client:
    return httpx.Client(
        base_url=_auth_base_url(),
        cookies=CookieJar(policy=RejectAllCookiePolicy()),
        timeout=httpx.Timeout(connect=2.0, read=5.0, write=5.0, pool=2.0),
        limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        follow_redirects=False,
        trust_env=False,
        headers={"Accept": "application/json", "User-Agent": "pricing-auth-adapter/1.0"},
    )


def get_auth_client() -> httpx.Client:
    """Return one thread-safe, process-wide client with a reject-all cookie jar."""
    global _client
    if _client is None:
        with _client_lock:
            if _client is None:
                _client = _build_auth_client()
    return _client


def _close_auth_client() -> None:
    global _client
    if _client is not None:
        _client.close()
        _client = None


atexit.register(_close_auth_client)


def _upstream_headers(request: HttpRequest) -> dict[str, str]:
    headers = {
        "Origin": f"{request.scheme}://{request.get_host()}",
        "Content-Type": "application/json",
    }
    if cookie := request.headers.get("Cookie"):
        headers["Cookie"] = cookie
    if authorization := request.headers.get("Authorization"):
        headers["Authorization"] = authorization
    return headers


def forward_auth_request(
    request: HttpRequest,
    method: str,
    path: str,
    *,
    json: Mapping[str, object] | None = None,
) -> AuthExchange:
    """Call a fixed Better Auth route without persisting or logging secrets."""
    try:
        upstream = get_auth_client().request(
            method,
            path,
            headers=_upstream_headers(request),
            json=json,
        )
    except httpx.RequestError as error:
        raise AuthServiceUnavailable from error

    cookies = tuple(upstream.headers.get_list("set-cookie"))
    if upstream.status_code >= 500:
        raise AuthServiceUnavailable

    if upstream.status_code == 204 or not upstream.content:
        data: object = None
    else:
        try:
            data = upstream.json()
        except ValueError as error:
            raise AuthProtocolError from error

    return AuthExchange(upstream.status_code, data, cookies)


def copy_set_cookie_headers(response: HttpResponse, raw_headers: Sequence[str]) -> None:
    """Copy every upstream cookie into Django's multi-cookie response container."""
    for raw_header in raw_headers:
        parsed: SimpleCookie[str] = SimpleCookie()
        try:
            parsed.load(raw_header)
        except CookieError as error:
            raise AuthProtocolError from error
        if not parsed:
            raise AuthProtocolError
        response.cookies.update(parsed)


def _map_user(data: object) -> AuthUser | None:
    if data is None:
        return None
    if not isinstance(data, dict):
        raise AuthProtocolError
    raw_user = data.get("user")
    if raw_user is None:
        return None
    if not isinstance(raw_user, dict):
        raise AuthProtocolError

    user_id = raw_user.get("id")
    email = raw_user.get("email")
    name = raw_user.get("name")
    if not all(isinstance(value, str) and value for value in (user_id, email, name)):
        raise AuthProtocolError
    return AuthUser(id=user_id, email=email, name=name)


def get_current_user(request: HttpRequest) -> AuthUser | None:
    """Resolve a session and retain any refresh cookies for the final response."""
    exchange = forward_auth_request(request, "GET", SESSION_PATH)
    pending = list(getattr(request, "better_auth_set_cookie_headers", ()))
    pending.extend(exchange.set_cookie_headers)
    request.better_auth_set_cookie_headers = tuple(pending)
    if exchange.status_code in {401, 403}:
        return None
    if exchange.status_code != 200:
        raise AuthProtocolError
    return _map_user(exchange.data)


def require_user(request: HttpRequest) -> AuthUser:
    """Return the authenticated user or raise the domain authentication error."""
    user = get_current_user(request)
    if user is None:
        raise Unauthenticated
    request.auth_user = user
    return user


def _auth_unavailable_response(request: HttpRequest) -> HttpResponse:
    return render(
        request,
        "pricing/auth.html",
        {
            "page_title": "Authentication unavailable",
            "service_unavailable": True,
            "active_navigation": "auth",
        },
        status=503,
    )


def better_auth_required(
    view: Callable[ViewParams, ResponseType],
) -> Callable[ViewParams, HttpResponse]:
    """Protect an HTML view and propagate Better Auth refresh cookies."""

    @wraps(view)
    def wrapped(request: HttpRequest, *args: ViewParams.args, **kwargs: ViewParams.kwargs):
        try:
            require_user(request)
        except Unauthenticated:
            query = urlencode({"next": request.get_full_path()})
            response = redirect(f"/auth?{query}")
        except AuthServiceUnavailable:
            response = _auth_unavailable_response(request)
        else:
            response = view(request, *args, **kwargs)

        try:
            copy_set_cookie_headers(
                response,
                cast(Sequence[str], getattr(request, "better_auth_set_cookie_headers", ())),
            )
        except AuthProtocolError:
            return _auth_unavailable_response(request)
        return response

    return wrapped


class BetterAuthBearerOrCookie(APIKeyCookie):
    """Cookie-aware Ninja auth; Authorization forwarding is future-compatible."""

    param_name = "better-auth.session_token"

    def authenticate(self, request: HttpRequest, key: str) -> AuthUser | None:  # noqa: ARG002
        try:
            return require_user(request)
        except Unauthenticated:
            return None


def exchange_error_message(exchange: AuthExchange, *, action: str) -> str | None:
    """Map upstream status only; never expose Better Auth bodies or credentials."""
    if 200 <= exchange.status_code < 300:
        return None
    if action == "sign-in" and exchange.status_code in {400, 401, 403}:
        return "The email or password is incorrect."
    if action == "sign-up" and exchange.status_code in {400, 409, 422}:
        return "An account could not be created with those details."
    raise AuthProtocolError
