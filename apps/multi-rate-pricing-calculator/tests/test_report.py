from datetime import date, timedelta

import pytest
from django.test import Client
from django.urls import reverse

from pricing.auth import AuthUser
from pricing.models import Document
from pricing.services import CalculationError, summarize_documents, validate_date_range

pytestmark = pytest.mark.django_db


def authenticate(monkeypatch, owner_id="owner-a"):
    monkeypatch.setattr(
        "pricing.auth.get_current_user",
        lambda request: AuthUser(owner_id, f"{owner_id}@example.com", owner_id),
    )


def make_document(issue_date, *, owner="owner-a", status="finalized", **totals):
    values = {
        "owner_id": owner,
        "title": f"Document {issue_date}",
        "customer_name": "Acme",
        "issue_date": issue_date,
        "status": status,
        "subtotal_cents": totals.get("subtotal_cents", 1_000),
        "total_discount_cents": totals.get("total_discount_cents", 100),
        "total_tax_cents": totals.get("total_tax_cents", 90),
        "grand_total_cents": totals.get("grand_total_cents", 990),
    }
    return Document.objects.create(**values)


def test_summary_is_one_owned_finalized_inclusive_snapshot_query(django_assert_num_queries):
    start = date(2026, 1, 1)
    end = date(2026, 1, 31)
    make_document(start, grand_total_cents=1_100, total_tax_cents=100, total_discount_cents=0)
    make_document(end, grand_total_cents=2_200, total_tax_cents=200, total_discount_cents=100)
    make_document(start - timedelta(days=1), grand_total_cents=9_999)
    make_document(end + timedelta(days=1), grand_total_cents=9_999)
    make_document(start, owner="owner-b", grand_total_cents=9_999)
    make_document(start, status="draft", grand_total_cents=9_999)

    with django_assert_num_queries(1):
        summary = summarize_documents("owner-a", start, end)

    assert summary.document_count == 2
    assert summary.grand_total_cents == 3_300
    assert summary.total_tax_cents == 300
    assert summary.total_discount_cents == 100


def test_empty_summary_returns_integer_zeroes():
    summary = summarize_documents("owner-a", date(2026, 1, 1), date(2026, 1, 1))
    assert summary.document_count == 0
    assert summary.grand_total_cents == 0
    assert summary.total_tax_cents == 0
    assert summary.total_discount_cents == 0


def test_range_boundaries_and_validation():
    start = date(2024, 1, 1)
    validate_date_range(start, start)
    validate_date_range(start, start + timedelta(days=365))
    with pytest.raises(CalculationError):
        validate_date_range(start, start - timedelta(days=1))
    with pytest.raises(CalculationError):
        validate_date_range(start, start + timedelta(days=366))
    with pytest.raises(CalculationError):
        validate_date_range("2026-01-01", start)


def test_report_first_load_defaults_to_current_month(monkeypatch):
    authenticate(monkeypatch)
    response = Client().get(reverse("report"))
    today = date.today()
    assert response.status_code == 200
    assert response.context["form"].is_valid()
    assert response.context["form"].cleaned_data == {
        "start_date": today.replace(day=1),
        "end_date": today,
    }


@pytest.mark.parametrize(
    "query",
    [
        {"start_date": "2026-02-01"},
        {"start_date": "bad", "end_date": "2026-02-01"},
        {"start_date": "2026-02-02", "end_date": "2026-02-01"},
    ],
)
def test_invalid_ranges_render_errors_without_report_query(monkeypatch, query):
    authenticate(monkeypatch)
    calls = []
    monkeypatch.setattr("pricing.views.summarize_documents", lambda *args: calls.append(args))
    response = Client().get(reverse("report"), query)
    assert response.status_code == 200
    assert response.context["summary"] is None
    assert response.context["form"].errors
    assert calls == []


def test_report_full_and_htmx_partial_match(monkeypatch):
    authenticate(monkeypatch)
    make_document(date(2026, 8, 12), grand_total_cents=4_215)
    query = {"start_date": "2026-08-12", "end_date": "2026-08-12"}
    full = Client().get(reverse("report"), query)
    partial = Client().get(reverse("report"), query, headers={"HX-Request": "true"})
    assert b"42.15" in full.content
    assert b"42.15" in partial.content
    assert b"<!doctype html>" in full.content
    assert b"<!doctype html>" not in partial.content
    assert "HX-Request" in partial.headers["Vary"]


def test_report_requires_authentication(monkeypatch):
    monkeypatch.setattr("pricing.auth.get_current_user", lambda request: None)
    response = Client().get(reverse("report"))
    assert response.status_code == 302
    assert response.url.startswith("/auth?next=")
