import json
from datetime import date

import pytest
from django.test import Client

from pricing.auth import AuthServiceUnavailable, AuthUser
from pricing.models import Document

pytestmark = pytest.mark.django_db


def authenticate(monkeypatch, owner_id="owner-a", *, refresh_cookie=False):
    def current_user(request):
        if refresh_cookie:
            request.better_auth_set_cookie_headers = (
                "better-auth.session_token=refreshed; Path=/; HttpOnly; SameSite=Lax",
            )
        return AuthUser(owner_id, f"{owner_id}@example.com", owner_id)

    monkeypatch.setattr("pricing.auth.get_current_user", current_user)


def api_client():
    client = Client()
    client.cookies["better-auth.session_token"] = "signed"
    return client


def document_payload(**overrides):
    values = {
        "title": "API proposal",
        "customer_name": "Acme",
        "issue_date": "2026-08-12",
    }
    values.update(overrides)
    return values


def line_payload(**overrides):
    values = {
        "description": "Implementation",
        "quantity": 2,
        "unit_price": "100.00",
        "discount": {"kind": "fixed", "amount": "20.00"},
        "tax_percent": "5",
    }
    values.update(overrides)
    return values


def post_json(client, path, payload):
    return client.post(path, data=json.dumps(payload), content_type="application/json")


def put_json(client, path, payload):
    return client.put(path, data=json.dumps(payload), content_type="application/json")


def test_complete_document_and_line_crud_contract(monkeypatch):
    authenticate(monkeypatch)
    client = api_client()

    empty = client.get("/api/documents")
    assert empty.status_code == 200
    assert empty.json() == []

    created = post_json(client, "/api/documents", document_payload())
    assert created.status_code == 201
    document_id = created.json()["id"]
    assert "owner_id" not in created.json()

    retrieved = client.get(f"/api/documents/{document_id}")
    assert retrieved.status_code == 200

    updated = put_json(
        client,
        f"/api/documents/{document_id}",
        document_payload(title="Updated API proposal"),
    )
    assert updated.status_code == 200
    assert updated.json()["title"] == "Updated API proposal"

    line_created = post_json(client, f"/api/documents/{document_id}/lines", line_payload())
    assert line_created.status_code == 201
    assert line_created.json()["grand_total_cents"] == 18_900
    line_id = line_created.json()["lines"][0]["id"]

    line_updated = put_json(
        client,
        f"/api/documents/{document_id}/lines/{line_id}",
        line_payload(
            quantity=1,
            discount={"kind": "percent", "percentage": "10"},
        ),
    )
    assert line_updated.status_code == 200
    assert line_updated.json()["grand_total_cents"] == 9_450

    line_deleted = client.delete(f"/api/documents/{document_id}/lines/{line_id}")
    assert line_deleted.status_code == 200
    assert line_deleted.json()["lines"] == []
    assert line_deleted.json()["grand_total_cents"] == 0

    deleted = client.delete(f"/api/documents/{document_id}")
    assert deleted.status_code == 204
    assert deleted.content == b""


def test_authentication_outage_and_refresh_cookie(monkeypatch):
    monkeypatch.setattr("pricing.auth.get_current_user", lambda request: None)
    unauthorized = api_client().get("/api/documents")
    assert unauthorized.status_code == 401
    assert unauthorized.json() == {"detail": "Authentication required."}

    def unavailable(_request):
        raise AuthServiceUnavailable

    monkeypatch.setattr("pricing.auth.get_current_user", unavailable)
    outage = api_client().get("/api/documents")
    assert outage.status_code == 503
    assert outage.json() == {"detail": "Authentication temporarily unavailable."}

    authenticate(monkeypatch, refresh_cookie=True)
    refreshed = api_client().get("/api/documents")
    assert refreshed.status_code == 200
    assert refreshed.cookies["better-auth.session_token"].value == "refreshed"


def test_cookie_authenticated_mutation_enforces_csrf(monkeypatch):
    authenticate(monkeypatch)
    client = Client(enforce_csrf_checks=True)
    client.cookies["better-auth.session_token"] = "signed"

    missing = post_json(client, "/api/documents", document_payload())
    assert missing.status_code == 403
    assert not Document.objects.exists()

    client.get("/auth")
    token = client.cookies["csrftoken"].value
    valid = client.post(
        "/api/documents",
        data=json.dumps(document_payload()),
        content_type="application/json",
        headers={"X-CSRFToken": token},
    )
    assert valid.status_code == 201


@pytest.mark.parametrize(
    "payload",
    [
        line_payload(quantity=0),
        line_payload(quantity=True),
        line_payload(quantity="2"),
        line_payload(unit_price=100),
        line_payload(unit_price="-1"),
        line_payload(unit_price="1.001"),
        line_payload(tax_percent="100.0001"),
        line_payload(discount={"kind": "fixed"}),
        line_payload(discount={"kind": "none", "amount": "1.00"}),
        line_payload(discount={"kind": "unknown"}),
        line_payload(discount={"kind": "fixed", "amount": "201.00"}),
    ],
)
def test_line_validation_rejects_invalid_shapes(monkeypatch, payload):
    authenticate(monkeypatch)
    document = Document.objects.create(
        owner_id="owner-a",
        title="Draft",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
    )
    response = post_json(api_client(), f"/api/documents/{document.id}/lines", payload)
    assert response.status_code == 422
    assert not document.lines.exists()


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("owner_id", "owner-b"),
        ("status", "finalized"),
        ("grand_total_cents", 1),
        ("subtotal_cents", 1),
    ],
)
def test_document_input_forbids_server_owned_fields(monkeypatch, field, value):
    authenticate(monkeypatch)
    payload = document_payload(**{field: value})
    response = post_json(api_client(), "/api/documents", payload)
    assert response.status_code == 422
    assert not Document.objects.exists()


def test_cross_owner_and_cross_document_lines_are_not_found(monkeypatch):
    authenticate(monkeypatch, "owner-b")
    first = Document.objects.create(
        owner_id="owner-a",
        title="First",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
    )
    second = Document.objects.create(
        owner_id="owner-b",
        title="Second",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
    )
    from pricing.services import add_line

    line = add_line(
        "owner-b",
        second.id,
        {
            "description": "Other",
            "quantity": 1,
            "unit_price_cents": 100,
            "fixed_discount_cents": None,
            "discount_percent_value": None,
            "tax_percent_value": __import__("decimal").Decimal("0"),
        },
    )

    assert api_client().get(f"/api/documents/{first.id}").status_code == 404
    mismatch = put_json(
        api_client(),
        f"/api/documents/{first.id}/lines/{line.id}",
        line_payload(),
    )
    assert mismatch.status_code == 404


def test_openapi_documents_explicit_stable_operations():
    schema = Client().get("/api/openapi.json")
    assert schema.status_code == 200
    paths = schema.json()["paths"]
    operation_ids = {
        operation["operationId"] for path in paths.values() for operation in path.values()
    }
    assert operation_ids == {
        "list_documents",
        "create_document",
        "retrieve_document",
        "update_document",
        "delete_document",
        "finalize_document",
        "duplicate_document",
        "create_document_line",
        "update_document_line",
        "delete_document_line",
        "summarize_documents",
    }
    assert {path: set(operations) for path, operations in paths.items()} == {
        "/api/documents": {"get", "post"},
        "/api/documents/{document_id}": {"get", "put", "delete"},
        "/api/documents/{document_id}/finalize": {"post"},
        "/api/documents/{document_id}/duplicate": {"post"},
        "/api/documents/{document_id}/lines": {"post"},
        "/api/documents/{document_id}/lines/{line_id}": {"put", "delete"},
        "/api/reports/summary": {"get"},
    }
    assert Client().get("/api/docs").status_code == 200


def test_report_api_uses_finalized_owned_stored_snapshots(monkeypatch):
    authenticate(monkeypatch)
    Document.objects.create(
        owner_id="owner-a",
        title="Included",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
        status="finalized",
        total_discount_cents=400,
        total_tax_cents=115,
        grand_total_cents=4_215,
    )
    Document.objects.create(
        owner_id="owner-a",
        title="Draft",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
        status="draft",
        grand_total_cents=99_999,
    )
    Document.objects.create(
        owner_id="owner-b",
        title="Foreign",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
        status="finalized",
        grand_total_cents=99_999,
    )

    response = api_client().get(
        "/api/reports/summary",
        {"start_date": "2026-08-12", "end_date": "2026-08-12"},
    )
    assert response.status_code == 200
    assert response.json() == {
        "start_date": "2026-08-12",
        "end_date": "2026-08-12",
        "document_count": 1,
        "grand_total_cents": 4_215,
        "total_tax_cents": 115,
        "total_discount_cents": 400,
    }


@pytest.mark.parametrize(
    "query",
    [
        {"start_date": "2026-01-01"},
        {"start_date": "2026-02-01", "end_date": "2026-01-01"},
        {"start_date": "2025-01-01", "end_date": "2026-01-02"},
    ],
)
def test_report_api_rejects_invalid_ranges(monkeypatch, query):
    authenticate(monkeypatch)
    assert api_client().get("/api/reports/summary", query).status_code == 422


def test_print_view_is_owned_snapshot_only_and_omits_controls(monkeypatch):
    authenticate(monkeypatch)
    document = Document.objects.create(
        owner_id="owner-a",
        title="Printable snapshot",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
        status="finalized",
        grand_total_cents=42_150,
    )

    def calculation_must_not_run(*_args, **_kwargs):
        raise AssertionError("print view must not calculate")

    monkeypatch.setattr("pricing.services.calculate_line", calculation_must_not_run)
    monkeypatch.setattr("pricing.services.recalculate_document", calculation_must_not_run)
    response = Client().get(f"/documents/{document.id}?print=1")
    content = response.content

    assert response.status_code == 200
    assert b"Printable snapshot" in content
    assert b"421.50" in content
    for control in [
        b"Save details",
        b"Add line",
        b"Edit",
        b"Remove",
        b"Delete draft",
        b"Finalize document",
        b"Duplicate as draft",
    ]:
        assert control not in content


def test_print_view_requires_auth_and_hides_foreign_documents(monkeypatch):
    document = Document.objects.create(
        owner_id="owner-a",
        title="Private",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
    )
    monkeypatch.setattr("pricing.auth.get_current_user", lambda request: None)
    assert Client().get(f"/documents/{document.id}?print=1").status_code == 302

    authenticate(monkeypatch, "owner-b")
    assert Client().get(f"/documents/{document.id}?print=1").status_code == 404


def test_authenticated_navigation_exposes_application_destinations(monkeypatch):
    authenticate(monkeypatch)
    response = Client().get("/")
    content = response.content
    assert response.status_code == 200
    for label in [b"Documents", b"New document", b"Reports", b"API docs", b"Sign out"]:
        assert label in content
    assert b'aria-current="page"' in content
