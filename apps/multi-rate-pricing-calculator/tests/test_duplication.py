from datetime import date
from decimal import Decimal

import pytest
from django.test import Client
from django.urls import reverse

import pricing.services as services
from pricing.auth import AuthUser
from pricing.models import Document

pytestmark = pytest.mark.django_db


def authenticate(monkeypatch, owner_id="owner-a"):
    monkeypatch.setattr(
        "pricing.auth.get_current_user",
        lambda request: AuthUser(owner_id, f"{owner_id}@example.com", owner_id),
    )


def finalized_document(owner_id="owner-a", *, title="Launch proposal"):
    document = services.create_document(
        owner_id,
        {
            "title": title,
            "customer_name": "Acme",
            "issue_date": date(2026, 8, 12),
        },
    )
    services.add_line(
        owner_id,
        document.id,
        {
            "description": "Implementation",
            "quantity": 2,
            "unit_price_cents": 10_000,
            "fixed_discount_cents": 2_000,
            "discount_percent_value": None,
            "tax_percent_value": Decimal("5"),
        },
    )
    return services.finalize_document(owner_id, document.id)


def test_service_duplicates_finalized_document_as_independent_draft():
    source = finalized_document()
    source_line = source.lines.get()

    duplicate = services.duplicate_document("owner-a", source.id)
    duplicate_line = duplicate.lines.get()

    source.refresh_from_db()
    assert source.status == Document.Status.FINALIZED
    assert duplicate.id != source.id
    assert duplicate.status == Document.Status.DRAFT
    assert duplicate.title == "Copy of Launch proposal"
    assert duplicate.customer_name == source.customer_name
    assert duplicate.issue_date == source.issue_date
    assert duplicate.grand_total_cents == source.grand_total_cents == 18_900
    assert duplicate_line.id != source_line.id
    assert duplicate_line.document_id == duplicate.id
    assert (
        duplicate_line.position,
        duplicate_line.description,
        duplicate_line.quantity,
        duplicate_line.unit_price_cents,
        duplicate_line.fixed_discount_cents,
        duplicate_line.discount_percent,
        duplicate_line.tax_percent,
    ) == (
        source_line.position,
        source_line.description,
        source_line.quantity,
        source_line.unit_price_cents,
        source_line.fixed_discount_cents,
        source_line.discount_percent,
        source_line.tax_percent,
    )

    services.update_document(
        "owner-a",
        duplicate.id,
        {
            "title": "Independent draft",
            "customer_name": "Acme",
            "issue_date": date(2026, 8, 13),
        },
    )
    source.refresh_from_db()
    assert source.title == "Launch proposal"
    assert source.issue_date == date(2026, 8, 12)


def test_duplicate_title_is_bounded_to_document_limit():
    source = finalized_document(title="A" * 200)
    duplicate = services.duplicate_document("owner-a", source.id)
    assert len(duplicate.title) == 200
    assert duplicate.title.startswith("Copy of ")


def test_duplicate_requires_owned_finalized_source():
    draft = services.create_document(
        "owner-a",
        {
            "title": "Draft",
            "customer_name": "Acme",
            "issue_date": date(2026, 8, 12),
        },
    )
    source = finalized_document()

    with pytest.raises(services.DocumentNotFinalized):
        services.duplicate_document("owner-a", draft.id)
    with pytest.raises(services.DocumentNotFound):
        services.duplicate_document("owner-b", source.id)
    assert Document.objects.count() == 2


def test_duplicate_rolls_back_all_writes_if_recalculation_fails(monkeypatch):
    source = finalized_document()

    def fail(_document):
        raise services.CalculationError("forced recalculation failure")

    monkeypatch.setattr(services, "recalculate_document", fail)
    with pytest.raises(services.CalculationError):
        services.duplicate_document("owner-a", source.id)

    assert list(Document.objects.values_list("id", flat=True)) == [source.id]
    assert source.lines.count() == 1


def test_html_duplicate_redirects_to_editable_draft(monkeypatch):
    authenticate(monkeypatch)
    source = finalized_document()
    client = Client()

    detail = client.get(reverse("document-detail", args=[source.id]))
    assert b"Duplicate as draft" in detail.content

    response = client.post(reverse("document-duplicate", args=[source.id]))
    duplicate = Document.objects.exclude(pk=source.id).get()
    assert response.status_code == 302
    assert response.url == reverse("document-detail", args=[duplicate.id])

    copied_detail = client.get(response.url)
    assert b"Copy of Launch proposal" in copied_detail.content
    assert b"Save details" in copied_detail.content
    assert b"189.00" in copied_detail.content


def test_html_and_api_duplicate_enforce_lifecycle_and_ownership(monkeypatch):
    authenticate(monkeypatch)
    draft = services.create_document(
        "owner-a",
        {
            "title": "Draft",
            "customer_name": "Acme",
            "issue_date": date(2026, 8, 12),
        },
    )
    foreign = finalized_document("owner-b")
    client = Client()
    client.cookies["better-auth.session_token"] = "signed"

    assert client.post(reverse("document-duplicate", args=[draft.id])).status_code == 409
    assert client.post(f"/api/documents/{draft.id}/duplicate").status_code == 409
    assert client.post(reverse("document-duplicate", args=[foreign.id])).status_code == 404
    assert client.post(f"/api/documents/{foreign.id}/duplicate").status_code == 404


def test_api_duplicate_returns_created_document(monkeypatch):
    authenticate(monkeypatch)
    source = finalized_document()
    client = Client()
    client.cookies["better-auth.session_token"] = "signed"

    response = client.post(f"/api/documents/{source.id}/duplicate")
    payload = response.json()

    assert response.status_code == 201
    assert payload["id"] != source.id
    assert payload["status"] == "draft"
    assert payload["title"] == "Copy of Launch proposal"
    assert payload["grand_total_cents"] == 18_900
    assert len(payload["lines"]) == 1
