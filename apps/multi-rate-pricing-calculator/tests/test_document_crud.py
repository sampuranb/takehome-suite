from datetime import date
from decimal import Decimal

import pytest
from django.test import Client
from django.urls import reverse

import pricing.services as services
from pricing.auth import AuthUser
from pricing.models import Document, LineItem

pytestmark = pytest.mark.django_db


def authenticate(monkeypatch, owner_id="owner-a"):
    monkeypatch.setattr(
        "pricing.auth.get_current_user",
        lambda request: AuthUser(owner_id, f"{owner_id}@example.com", owner_id),
    )


def document_data(**overrides):
    values = {
        "title": "Launch proposal",
        "customer_name": "Acme",
        "issue_date": date(2026, 8, 12),
    }
    values.update(overrides)
    return values


def line_data(**overrides):
    values = {
        "description": "Implementation",
        "quantity": 2,
        "unit_price_cents": 10_000,
        "fixed_discount_cents": 2_000,
        "discount_percent_value": None,
        "tax_percent_value": Decimal("5"),
    }
    values.update(overrides)
    return values


def line_form_data(**overrides):
    values = {
        "description": "Implementation",
        "quantity": "2",
        "unit_price": "100.00",
        "discount_kind": "fixed",
        "fixed_discount": "20.00",
        "discount_percent": "",
        "tax_percent": "5",
    }
    values.update(overrides)
    return values


def test_service_crud_recalculates_authoritative_snapshots():
    document = services.create_document("owner-a", document_data())
    line = services.add_line("owner-a", document.id, line_data())

    document.refresh_from_db()
    assert (line.subtotal_cents, line.discount_cents, line.tax_cents, line.line_total_cents) == (
        20_000,
        2_000,
        900,
        18_900,
    )
    assert document.grand_total_cents == 18_900

    services.update_line(
        "owner-a",
        document.id,
        line.id,
        line_data(quantity=1, fixed_discount_cents=None, discount_percent_value=Decimal("10")),
    )
    document.refresh_from_db()
    assert document.grand_total_cents == 9_450

    services.update_document("owner-a", document.id, document_data(title="Updated proposal"))
    document.refresh_from_db()
    assert document.title == "Updated proposal"

    services.remove_line("owner-a", document.id, line.id)
    document.refresh_from_db()
    assert document.grand_total_cents == 0

    services.delete_document("owner-a", document.id)
    assert not Document.objects.filter(pk=document.id).exists()


def test_every_service_lookup_is_owner_scoped():
    document = services.create_document("owner-a", document_data())
    line = services.add_line("owner-a", document.id, line_data())

    with pytest.raises(services.DocumentNotFound):
        services.get_owned_document("owner-b", document.id)
    with pytest.raises(services.DocumentNotFound):
        services.update_document("owner-b", document.id, document_data())
    with pytest.raises(services.DocumentNotFound):
        services.add_line("owner-b", document.id, line_data())
    with pytest.raises(services.DocumentNotFound):
        services.update_line("owner-b", document.id, line.id, line_data())
    with pytest.raises(services.DocumentNotFound):
        services.remove_line("owner-b", document.id, line.id)
    with pytest.raises(services.DocumentNotFound):
        services.delete_document("owner-b", document.id)


def test_failed_recalculation_rolls_back_new_line(monkeypatch):
    document = services.create_document("owner-a", document_data())

    def fail(_document):
        raise services.CalculationError("forced recalculation failure")

    monkeypatch.setattr(services, "recalculate_document", fail)
    with pytest.raises(services.CalculationError):
        services.add_line("owner-a", document.id, line_data())
    assert not LineItem.objects.filter(document=document).exists()


def test_fixed_discount_above_subtotal_is_rejected_before_service_call(monkeypatch):
    authenticate(monkeypatch)
    document = services.create_document("owner-a", document_data())

    response = Client().post(
        reverse("line-add", kwargs={"document_id": document.id}),
        line_form_data(fixed_discount="201.00"),
    )

    assert response.status_code == 400
    assert b"Discount cannot exceed" in response.content
    assert not document.lines.exists()


def test_html_create_detail_edit_and_delete(monkeypatch):
    authenticate(monkeypatch)
    client = Client()
    create_response = client.post(
        reverse("document-create"),
        {"title": "Web quote", "customer_name": "Northwind", "issue_date": "2026-08-12"},
    )
    document = Document.objects.get()
    assert create_response.status_code == 302
    assert create_response.url == reverse("document-detail", args=[document.id])

    detail = client.get(create_response.url)
    assert detail.status_code == 200
    assert b"Web quote" in detail.content

    update = client.post(
        reverse("document-update", args=[document.id]),
        {"title": "Revised", "customer_name": "Northwind", "issue_date": "2026-08-13"},
    )
    assert update.status_code == 302
    document.refresh_from_db()
    assert document.title == "Revised"

    delete = client.post(reverse("document-delete", args=[document.id]))
    assert delete.status_code == 302
    assert not Document.objects.filter(pk=document.id).exists()


def test_htmx_line_mutations_return_authoritative_document_partial(monkeypatch):
    authenticate(monkeypatch)
    document = services.create_document("owner-a", document_data())
    client = Client()

    add = client.post(
        reverse("line-add", args=[document.id]),
        line_form_data(),
        headers={"HX-Request": "true"},
    )
    line = document.lines.get()
    assert add.status_code == 200
    assert b"<!doctype html>" not in add.content
    assert b"189.00" in add.content

    update = client.post(
        reverse("line-edit", args=[document.id, line.id]),
        line_form_data(quantity="1", fixed_discount="", discount_kind="none"),
        headers={"HX-Request": "true"},
    )
    assert update.status_code == 200
    assert b"105.00" in update.content

    remove = client.post(
        reverse("line-remove", args=[document.id, line.id]),
        headers={"HX-Request": "true"},
    )
    assert remove.status_code == 200
    assert b"No lines yet" in remove.content
    assert b"Grand total" in remove.content


def test_cross_owner_html_access_is_not_found(monkeypatch):
    authenticate(monkeypatch, "owner-b")
    document = services.create_document("owner-a", document_data())

    assert Client().get(reverse("document-detail", args=[document.id])).status_code == 404
    assert (
        Client().post(reverse("line-add", args=[document.id]), line_form_data()).status_code == 404
    )


def test_line_edit_rejects_line_from_another_owned_document(monkeypatch):
    authenticate(monkeypatch)
    first = services.create_document("owner-a", document_data(title="First"))
    second = services.create_document("owner-a", document_data(title="Second"))
    other_line = services.add_line("owner-a", second.id, line_data())

    response = Client().post(reverse("line-edit", args=[first.id, other_line.id]), line_form_data())
    assert response.status_code == 404


def test_invalid_metadata_does_not_write(monkeypatch):
    authenticate(monkeypatch)
    response = Client().post(
        reverse("document-create"),
        {"title": "", "customer_name": "", "issue_date": "not-a-date"},
    )
    assert response.status_code == 400
    assert not Document.objects.exists()
    assert b"field-error" in response.content
