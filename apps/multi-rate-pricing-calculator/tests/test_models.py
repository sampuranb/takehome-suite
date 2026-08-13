from datetime import date
from decimal import Decimal

import pytest
from django.db import IntegrityError, transaction

from pricing.models import Document, LineItem
from pricing.services import (
    MAX_MONEY_CENTS,
    apply_document_snapshot,
    apply_line_snapshot,
    calculate_document,
    calculate_line,
)

pytestmark = pytest.mark.django_db


def make_document(**overrides):
    values = {
        "owner_id": "better-auth-user-a",
        "title": "Launch pricing",
        "customer_name": "Acme",
        "issue_date": date(2026, 8, 12),
    }
    values.update(overrides)
    return Document.objects.create(**values)


def make_line(document, **overrides):
    values = {
        "document": document,
        "position": 1,
        "description": "Consulting",
        "quantity": 2,
        "unit_price_cents": 10_000,
        "tax_percent": Decimal("5"),
    }
    values.update(overrides)
    return LineItem.objects.create(**values)


def assert_integrity_error(create):
    with pytest.raises(IntegrityError), transaction.atomic():
        create()


def test_document_defaults_opaque_owners_and_timestamps():
    first = make_document()
    second = make_document(owner_id="external|tenant:user/β", title="Second")

    assert first.status == Document.Status.DRAFT
    assert first.subtotal_cents == first.grand_total_cents == 0
    assert first.created_at is not None
    assert first.updated_at is not None
    assert second.owner_id == "external|tenant:user/β"


def test_line_order_unique_position_and_cascade():
    document = make_document()
    second = make_line(document, position=2, description="Second")
    first = make_line(document, position=1, description="First")

    assert list(document.lines.values_list("id", flat=True)) == [first.id, second.id]
    assert_integrity_error(lambda: make_line(document, position=1, description="Duplicate"))
    document.delete()
    assert not LineItem.objects.filter(pk__in=[first.pk, second.pk]).exists()


@pytest.mark.parametrize(
    "overrides",
    [
        {"quantity": 0},
        {"unit_price_cents": -1},
        {"unit_price_cents": MAX_MONEY_CENTS + 1},
        {"fixed_discount_cents": -1},
        {"discount_percent": Decimal("100.0001")},
        {"tax_percent": Decimal("-0.0001")},
        {"tax_percent": Decimal("100.0001")},
        {"fixed_discount_cents": 10, "discount_percent": Decimal("1")},
        {"subtotal_cents": -1},
        {"line_total_cents": MAX_MONEY_CENTS + 1},
    ],
)
def test_line_database_constraints_reject_invalid_direct_writes(overrides):
    document = make_document()
    assert_integrity_error(lambda: make_line(document, **overrides))


@pytest.mark.parametrize(
    "overrides",
    [
        {"status": "unknown"},
        {"subtotal_cents": -1},
        {"total_discount_cents": MAX_MONEY_CENTS + 1},
        {"total_tax_cents": -1},
        {"grand_total_cents": -1},
    ],
)
def test_document_database_constraints_reject_invalid_direct_writes(overrides):
    assert_integrity_error(lambda: make_document(**overrides))


def test_nullable_discount_shapes_and_snapshot_round_trip():
    document = make_document()
    line = make_line(document, discount_percent=Decimal("12.3456"))
    line_result = calculate_line(
        quantity=line.quantity,
        unit_price_cents=line.unit_price_cents,
        discount_percent=line.discount_percent,
        tax_percent=line.tax_percent,
    )
    apply_line_snapshot(line, line_result)
    line.save()

    document_result = calculate_document([line_result])
    apply_document_snapshot(document, document_result)
    document.save()

    line.refresh_from_db()
    document.refresh_from_db()
    assert line.discount_percent == Decimal("12.3456")
    assert line.line_total_cents == line_result.line_total_cents
    assert document.grand_total_cents == document_result.grand_total_cents

    fixed = make_line(
        document,
        position=2,
        description="Fixed",
        fixed_discount_cents=0,
        discount_percent=None,
    )
    no_discount = make_line(document, position=3, description="None")
    assert fixed.fixed_discount_cents == 0
    assert no_discount.fixed_discount_cents is None
    assert no_discount.discount_percent is None
