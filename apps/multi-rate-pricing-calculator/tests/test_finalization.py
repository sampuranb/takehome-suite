import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from decimal import Decimal
from threading import Barrier

import pytest
from django.db import connections
from django.test import Client
from django.urls import reverse

from pricing.auth import AuthUser
from pricing.models import Document
from pricing.services import (
    EmptyDocument,
    ImmutableDocument,
    add_line,
    finalize_document,
)

pytestmark = pytest.mark.django_db(transaction=True)


def authenticate(monkeypatch, owner_id="owner-a"):
    monkeypatch.setattr(
        "pricing.auth.get_current_user",
        lambda request: AuthUser(owner_id, f"{owner_id}@example.com", owner_id),
    )


def make_document(owner_id="owner-a"):
    return Document.objects.create(
        owner_id=owner_id,
        title="Final quote",
        customer_name="Acme",
        issue_date=date(2026, 8, 12),
    )


def add_sample_line(document):
    return add_line(
        document.owner_id,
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


def api_client():
    client = Client()
    client.cookies["better-auth.session_token"] = "signed"
    return client


def line_payload():
    return {
        "description": "Updated",
        "quantity": 1,
        "unit_price": "10.00",
        "discount": {"kind": "none"},
        "tax_percent": "0",
    }


def request_json(client, method, path, payload=None):
    return getattr(client, method)(
        path,
        data=json.dumps(payload) if payload is not None else None,
        content_type="application/json",
    )


def test_finalize_recalculates_and_freezes_authoritative_snapshot():
    document = make_document()
    line = add_sample_line(document)
    Document.objects.filter(pk=document.id).update(grand_total_cents=1)

    finalized = finalize_document("owner-a", document.id)
    line.refresh_from_db()

    assert finalized.status == Document.Status.FINALIZED
    assert finalized.subtotal_cents == 20_000
    assert finalized.total_discount_cents == 2_000
    assert finalized.total_tax_cents == 900
    assert finalized.grand_total_cents == 18_900
    assert line.line_total_cents == 18_900

    with pytest.raises(ImmutableDocument):
        finalize_document("owner-a", document.id)


def test_empty_document_cannot_be_finalized():
    with pytest.raises(EmptyDocument):
        finalize_document("owner-a", make_document().id)


def test_two_concurrent_finalizations_have_one_winner():
    document = make_document()
    add_sample_line(document)
    ready = Barrier(2)

    def worker():
        connections.close_all()
        ready.wait(timeout=5)
        try:
            finalize_document("owner-a", document.id)
        except ImmutableDocument:
            result = "immutable"
        else:
            result = "finalized"
        finally:
            connections.close_all()
        return result

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _index: worker(), range(2)))

    assert sorted(results) == ["finalized", "immutable"]
    document.refresh_from_db()
    assert document.status == Document.Status.FINALIZED
    assert document.grand_total_cents == 18_900


def test_html_finalize_and_read_only_presentation(monkeypatch):
    authenticate(monkeypatch)
    document = make_document()
    add_sample_line(document)
    client = Client()

    response = client.post(reverse("document-finalize", args=[document.id]))
    assert response.status_code == 302

    detail = client.get(reverse("document-detail", args=[document.id]))
    assert b"Snapshots are locked" in detail.content
    assert b"Save details" not in detail.content
    assert b"Add line" not in detail.content
    assert b"Delete draft" not in detail.content

    repeat = client.post(reverse("document-finalize", args=[document.id]))
    assert repeat.status_code == 409


def test_empty_html_and_api_finalize_return_conflict(monkeypatch):
    authenticate(monkeypatch)
    document = make_document()
    html = Client().post(reverse("document-finalize", args=[document.id]))
    api = api_client().post(f"/api/documents/{document.id}/finalize")
    assert html.status_code == 409
    assert api.status_code == 409
    assert api.json() == {"detail": "Add at least one line before finalizing."}


def test_every_valid_html_mutation_is_blocked_after_finalization(monkeypatch):
    authenticate(monkeypatch)
    document = make_document()
    line = add_sample_line(document)
    finalize_document("owner-a", document.id)
    client = Client()

    responses = [
        client.post(
            reverse("document-update", args=[document.id]),
            {"title": "Changed", "customer_name": "Acme", "issue_date": "2026-08-12"},
        ),
        client.post(
            reverse("line-add", args=[document.id]),
            {
                "description": "New",
                "quantity": "1",
                "unit_price": "10.00",
                "discount_kind": "none",
                "fixed_discount": "",
                "discount_percent": "",
                "tax_percent": "0",
            },
        ),
        client.post(
            reverse("line-edit", args=[document.id, line.id]),
            {
                "description": "Changed",
                "quantity": "1",
                "unit_price": "10.00",
                "discount_kind": "none",
                "fixed_discount": "",
                "discount_percent": "",
                "tax_percent": "0",
            },
        ),
        client.post(reverse("line-remove", args=[document.id, line.id])),
        client.post(reverse("document-delete", args=[document.id])),
    ]
    assert [response.status_code for response in responses] == [409] * 5
    assert Document.objects.filter(pk=document.id, status="finalized").exists()


def test_every_api_mutation_is_blocked_after_finalization(monkeypatch):
    authenticate(monkeypatch)
    document = make_document()
    line = add_sample_line(document)
    finalize_document("owner-a", document.id)
    client = api_client()

    responses = [
        request_json(
            client,
            "put",
            f"/api/documents/{document.id}",
            {"title": "Changed", "customer_name": "Acme", "issue_date": "2026-08-12"},
        ),
        request_json(
            client,
            "post",
            f"/api/documents/{document.id}/lines",
            line_payload(),
        ),
        request_json(
            client,
            "put",
            f"/api/documents/{document.id}/lines/{line.id}",
            line_payload(),
        ),
        client.delete(f"/api/documents/{document.id}/lines/{line.id}"),
        client.delete(f"/api/documents/{document.id}"),
        client.post(f"/api/documents/{document.id}/finalize"),
    ]
    assert [response.status_code for response in responses] == [409] * 6
