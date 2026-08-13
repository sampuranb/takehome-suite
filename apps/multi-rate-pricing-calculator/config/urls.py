"""Root URL routes and operational endpoints."""

from django.db import connection
from django.db.utils import DatabaseError
from django.http import HttpRequest, JsonResponse
from django.urls import path
from django.views.decorators.http import require_GET

from pricing.api import api
from pricing.views import (
    auth_page,
    document_create,
    document_delete,
    document_detail,
    document_duplicate,
    document_finalize,
    document_update,
    home,
    line_add,
    line_edit,
    line_remove,
    report_view,
    sign_in,
    sign_out,
    sign_up,
)


@require_GET
def health_view(_request: HttpRequest) -> JsonResponse:
    """Report readiness only when PostgreSQL accepts a probe query."""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            database_is_ready = cursor.fetchone() == (1,)
    except DatabaseError:
        database_is_ready = False

    if not database_is_ready:
        return JsonResponse(
            {
                "status": "unavailable",
                "service": "multi-rate-pricing-calculator",
                "database": "down",
            },
            status=503,
        )

    return JsonResponse(
        {
            "status": "ok",
            "service": "multi-rate-pricing-calculator",
            "database": "up",
        }
    )


urlpatterns = [
    path("api/", api.urls),
    path("", home, name="home"),
    path("auth", auth_page, name="auth"),
    path("auth/sign-up", sign_up, name="sign-up"),
    path("auth/sign-in", sign_in, name="sign-in"),
    path("auth/sign-out", sign_out, name="sign-out"),
    path("documents/new", document_create, name="document-create"),
    path("documents/<int:document_id>", document_detail, name="document-detail"),
    path("documents/<int:document_id>/edit", document_update, name="document-update"),
    path("documents/<int:document_id>/delete", document_delete, name="document-delete"),
    path(
        "documents/<int:document_id>/finalize",
        document_finalize,
        name="document-finalize",
    ),
    path(
        "documents/<int:document_id>/duplicate",
        document_duplicate,
        name="document-duplicate",
    ),
    path("documents/<int:document_id>/lines", line_add, name="line-add"),
    path(
        "documents/<int:document_id>/lines/<int:line_id>/edit",
        line_edit,
        name="line-edit",
    ),
    path(
        "documents/<int:document_id>/lines/<int:line_id>/delete",
        line_remove,
        name="line-remove",
    ),
    path("health", health_view, name="health"),
    path("reports", report_view, name="report"),
]
