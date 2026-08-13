"""HTML views and the shared full-page/HTMX rendering convention."""

from collections.abc import Mapping
from datetime import date
from typing import Any

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.http import Http404, HttpRequest, HttpResponse
from django.middleware.csrf import rotate_token
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils.cache import patch_vary_headers
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.debug import sensitive_post_parameters
from django.views.decorators.http import require_GET, require_POST

from pricing.auth import (
    SIGN_IN_PATH,
    SIGN_OUT_PATH,
    SIGN_UP_PATH,
    AuthProtocolError,
    AuthServiceUnavailable,
    better_auth_required,
    copy_set_cookie_headers,
    exchange_error_message,
    forward_auth_request,
)
from pricing.forms import DateRangeForm, DocumentForm, LineItemForm
from pricing.models import Document
from pricing.services import (
    CalculationError,
    DocumentNotFinalized,
    DocumentNotFound,
    EmptyDocument,
    ImmutableDocument,
    LineNotFound,
    add_line,
    create_document,
    delete_document,
    duplicate_document,
    finalize_document,
    get_owned_document,
    remove_line,
    summarize_documents,
    update_document,
    update_line,
)


def is_htmx_request(request: HttpRequest) -> bool:
    """Return whether django-htmx identified an HTMX request."""
    return bool(request.htmx)


def render_for_request(
    request: HttpRequest,
    full_template: str,
    partial_name: str,
    context: Mapping[str, Any] | None = None,
) -> HttpResponse:
    """Render a complete page normally and one named partial for HTMX."""
    template_name = f"{full_template}#{partial_name}" if is_htmx_request(request) else full_template
    response = render(request, template_name, context=dict(context or {}))
    patch_vary_headers(response, ("HX-Request",))
    return response


@better_auth_required
def home(request: HttpRequest) -> HttpResponse:
    """Render the owned document list and application introduction."""
    context = {
        "active_navigation": "home",
        "documents": Document.objects.filter(owner_id=request.auth_user.id),
        "page_title": "Home",
    }
    return render_for_request(request, "pricing/home.html", "home-content", context)


def safe_next_url(request: HttpRequest) -> str:
    """Accept only a local redirect destination from the current host."""
    candidate = request.POST.get("next") or request.GET.get("next") or ""
    if candidate and url_has_allowed_host_and_scheme(
        candidate,
        allowed_hosts={request.get_host()},
        require_https=request.is_secure(),
    ):
        return candidate
    return reverse("home")


def _auth_context(
    request: HttpRequest,
    *,
    mode: str,
    error: str | None = None,
    values: Mapping[str, str] | None = None,
) -> dict[str, object]:
    return {
        "active_navigation": "auth",
        "auth_mode": mode,
        "auth_error": error,
        "next_url": safe_next_url(request),
        "page_title": "Create account" if mode == "sign-up" else "Sign in",
        "values": dict(values or {}),
    }


def _render_auth(
    request: HttpRequest,
    *,
    mode: str,
    error: str | None = None,
    values: Mapping[str, str] | None = None,
    status: int = 200,
) -> HttpResponse:
    return render(
        request,
        "pricing/auth.html",
        _auth_context(request, mode=mode, error=error, values=values),
        status=status,
    )


@require_GET
def auth_page(request: HttpRequest) -> HttpResponse:
    mode = "sign-up" if request.GET.get("mode") == "sign-up" else "sign-in"
    return _render_auth(request, mode=mode)


def _validate_auth_input(
    request: HttpRequest, *, include_name: bool
) -> tuple[dict[str, str], str | None]:
    name = request.POST.get("name", "").strip()
    email = request.POST.get("email", "").strip().lower()
    password = request.POST.get("password", "")
    values = {"name": name, "email": email}

    if include_name and not 1 <= len(name) <= 100:
        return values, "Enter your name."
    try:
        validate_email(email)
    except ValidationError:
        return values, "Enter a valid email address."
    if not 8 <= len(password) <= 128:
        return values, "Password must contain between 8 and 128 characters."
    return values, None


@sensitive_post_parameters("password")
@require_POST
def sign_up(request: HttpRequest) -> HttpResponse:
    values, error = _validate_auth_input(request, include_name=True)
    if error:
        return _render_auth(request, mode="sign-up", error=error, values=values, status=400)

    try:
        exchange = forward_auth_request(
            request,
            "POST",
            SIGN_UP_PATH,
            json={**values, "password": request.POST["password"]},
        )
        error = exchange_error_message(exchange, action="sign-up")
    except AuthServiceUnavailable:
        return _render_auth(
            request,
            mode="sign-up",
            error="Authentication is temporarily unavailable. Try again shortly.",
            values=values,
            status=503,
        )
    if error:
        response = _render_auth(request, mode="sign-up", error=error, values=values, status=400)
    else:
        rotate_token(request)
        response = redirect(safe_next_url(request))
    try:
        copy_set_cookie_headers(response, exchange.set_cookie_headers)
    except AuthProtocolError:
        return _render_auth(
            request,
            mode="sign-up",
            error="Authentication is temporarily unavailable. Try again shortly.",
            values=values,
            status=503,
        )
    return response


def _owned_document_or_404(owner_id: str, document_id: int):
    try:
        return get_owned_document(owner_id, document_id)
    except DocumentNotFound as error:
        raise Http404 from error


def _document_context(
    document=None,
    *,
    document_form=None,
    line_form=None,
    editing_line_id: int | None = None,
    print_mode: bool = False,
) -> dict[str, object]:
    return {
        "active_navigation": "documents",
        "document": document,
        "document_form": document_form or DocumentForm(instance=document),
        "line_form": line_form or LineItemForm(),
        "editing_line_id": editing_line_id,
        "page_title": document.title if document else "New document",
        "print_mode": print_mode,
    }


def _document_response(request: HttpRequest, context, *, status: int = 200) -> HttpResponse:
    response = render_for_request(request, "pricing/document.html", "document-content", context)
    response.status_code = status
    return response


def _mutation_success(request: HttpRequest, document_id: int) -> HttpResponse:
    if not is_htmx_request(request):
        return redirect("document-detail", document_id=document_id)
    document = _owned_document_or_404(request.auth_user.id, document_id)
    return _document_response(request, _document_context(document))


@better_auth_required
def document_create(request: HttpRequest) -> HttpResponse:
    if request.method == "POST":
        form = DocumentForm(request.POST)
        if form.is_valid():
            document = create_document(request.auth_user.id, form.cleaned_data)
            return redirect("document-detail", document_id=document.id)
        return _document_response(request, _document_context(document_form=form), status=400)
    if request.method != "GET":
        return HttpResponse(status=405)
    return _document_response(request, _document_context())


@better_auth_required
@require_GET
def document_detail(request: HttpRequest, document_id: int) -> HttpResponse:
    document = _owned_document_or_404(request.auth_user.id, document_id)
    return _document_response(
        request,
        _document_context(document, print_mode=request.GET.get("print") == "1"),
    )


@better_auth_required
@require_POST
def document_update(request: HttpRequest, document_id: int) -> HttpResponse:
    document = _owned_document_or_404(request.auth_user.id, document_id)
    form = DocumentForm(request.POST, instance=document)
    if not form.is_valid():
        return _document_response(
            request, _document_context(document, document_form=form), status=400
        )
    try:
        update_document(request.auth_user.id, document_id, form.cleaned_data)
    except DocumentNotFound as error:
        raise Http404 from error
    except ImmutableDocument as error:
        return HttpResponse(str(error), status=409)
    return _mutation_success(request, document_id)


@better_auth_required
@require_POST
def document_delete(request: HttpRequest, document_id: int) -> HttpResponse:
    try:
        delete_document(request.auth_user.id, document_id)
    except DocumentNotFound as error:
        raise Http404 from error
    except ImmutableDocument as error:
        return HttpResponse(str(error), status=409)
    return redirect("home")


@better_auth_required
@require_POST
def document_finalize(request: HttpRequest, document_id: int) -> HttpResponse:
    try:
        finalize_document(request.auth_user.id, document_id)
    except DocumentNotFound as error:
        raise Http404 from error
    except (EmptyDocument, ImmutableDocument) as error:
        return HttpResponse(str(error), status=409)
    return _mutation_success(request, document_id)


@better_auth_required
@require_POST
def document_duplicate(request: HttpRequest, document_id: int) -> HttpResponse:
    try:
        duplicate = duplicate_document(request.auth_user.id, document_id)
    except DocumentNotFound as error:
        raise Http404 from error
    except DocumentNotFinalized as error:
        return HttpResponse(str(error), status=409)
    return redirect("document-detail", document_id=duplicate.id)


@better_auth_required
@require_POST
def line_add(request: HttpRequest, document_id: int) -> HttpResponse:
    document = _owned_document_or_404(request.auth_user.id, document_id)
    form = LineItemForm(request.POST)
    if form.is_valid():
        try:
            add_line(request.auth_user.id, document_id, form.cleaned_data)
        except CalculationError as error:
            form.add_error(None, str(error))
        except ImmutableDocument as error:
            return HttpResponse(str(error), status=409)
        except DocumentNotFound as error:
            raise Http404 from error
    if form.errors:
        document.refresh_from_db()
        return _document_response(request, _document_context(document, line_form=form), status=400)
    return _mutation_success(request, document_id)


@better_auth_required
def line_edit(request: HttpRequest, document_id: int, line_id: int) -> HttpResponse:
    document = _owned_document_or_404(request.auth_user.id, document_id)
    try:
        line = document.lines.get(pk=line_id)
    except document.lines.model.DoesNotExist as error:
        raise Http404 from error

    if request.method == "GET":
        form = LineItemForm(initial=LineItemForm.initial_for(line))
        return _document_response(
            request,
            _document_context(document, line_form=form, editing_line_id=line_id),
        )
    if request.method != "POST":
        return HttpResponse(status=405)

    form = LineItemForm(request.POST)
    if form.is_valid():
        try:
            update_line(request.auth_user.id, document_id, line_id, form.cleaned_data)
        except CalculationError as error:
            form.add_error(None, str(error))
        except ImmutableDocument as error:
            return HttpResponse(str(error), status=409)
        except (DocumentNotFound, LineNotFound) as error:
            raise Http404 from error
    if form.errors:
        document.refresh_from_db()
        return _document_response(
            request,
            _document_context(document, line_form=form, editing_line_id=line_id),
            status=400,
        )
    return _mutation_success(request, document_id)


@better_auth_required
@require_POST
def line_remove(request: HttpRequest, document_id: int, line_id: int) -> HttpResponse:
    try:
        remove_line(request.auth_user.id, document_id, line_id)
    except (DocumentNotFound, LineNotFound) as error:
        raise Http404 from error
    except ImmutableDocument as error:
        return HttpResponse(str(error), status=409)
    return _mutation_success(request, document_id)


@better_auth_required
@require_GET
def report_view(request: HttpRequest) -> HttpResponse:
    today = date.today()
    defaults = {"start_date": today.replace(day=1), "end_date": today}
    form = DateRangeForm(request.GET if request.GET else defaults)
    summary = None
    if form.is_valid():
        summary = summarize_documents(
            request.auth_user.id,
            form.cleaned_data["start_date"],
            form.cleaned_data["end_date"],
        )
    return render_for_request(
        request,
        "pricing/report.html",
        "report-content",
        {
            "active_navigation": "reports",
            "form": form,
            "page_title": "Summary report",
            "summary": summary,
        },
    )


@sensitive_post_parameters("password")
@require_POST
def sign_in(request: HttpRequest) -> HttpResponse:
    values, error = _validate_auth_input(request, include_name=False)
    if error:
        return _render_auth(request, mode="sign-in", error=error, values=values, status=400)

    try:
        exchange = forward_auth_request(
            request,
            "POST",
            SIGN_IN_PATH,
            json={"email": values["email"], "password": request.POST["password"]},
        )
        error = exchange_error_message(exchange, action="sign-in")
    except AuthServiceUnavailable:
        return _render_auth(
            request,
            mode="sign-in",
            error="Authentication is temporarily unavailable. Try again shortly.",
            values=values,
            status=503,
        )
    if error:
        response = _render_auth(request, mode="sign-in", error=error, values=values, status=400)
    else:
        rotate_token(request)
        response = redirect(safe_next_url(request))
    try:
        copy_set_cookie_headers(response, exchange.set_cookie_headers)
    except AuthProtocolError:
        return _render_auth(
            request,
            mode="sign-in",
            error="Authentication is temporarily unavailable. Try again shortly.",
            values=values,
            status=503,
        )
    return response


@require_POST
def sign_out(request: HttpRequest) -> HttpResponse:
    try:
        exchange = forward_auth_request(request, "POST", SIGN_OUT_PATH)
        if not 200 <= exchange.status_code < 300:
            raise AuthProtocolError
    except AuthServiceUnavailable:
        return _render_auth(
            request,
            mode="sign-in",
            error="Authentication is temporarily unavailable. Try again shortly.",
            status=503,
        )
    response = redirect(reverse("auth"))
    try:
        copy_set_cookie_headers(response, exchange.set_cookie_headers)
    except AuthProtocolError:
        return _render_auth(
            request,
            mode="sign-in",
            error="Authentication is temporarily unavailable. Try again shortly.",
            status=503,
        )
    return response
