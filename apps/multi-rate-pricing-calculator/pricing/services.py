"""Exact pricing calculations and snapshot helpers."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Protocol

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, Max, Sum

MAX_MONEY_CENTS = 9_000_000_000_000
MAX_QUANTITY = 1_000_000
MAX_PERCENT = Decimal("100")

_MONEY_PATTERN = re.compile(r"\d+(?:\.\d{1,2})?\Z")
_PERCENT_PATTERN = re.compile(r"\d+(?:\.\d{1,4})?\Z")
_ONE_CENT = Decimal("1")
_HUNDRED = Decimal("100")


def format_cents(value: int) -> str:
    """Format checked integer cents as an unambiguous two-decimal amount."""
    cents = _bounded_cents(value, label="Money")
    whole, remainder = divmod(cents, 100)
    return f"{whole}.{remainder:02d}"


class CalculationError(ValueError):
    """Pricing input cannot produce a valid, persistable snapshot."""


@dataclass(frozen=True, slots=True)
class LineCalculation:
    subtotal_cents: int
    discount_cents: int
    discounted_subtotal_cents: int
    tax_cents: int
    line_total_cents: int


@dataclass(frozen=True, slots=True)
class DocumentCalculation:
    subtotal_cents: int
    total_discount_cents: int
    total_tax_cents: int
    grand_total_cents: int


@dataclass(frozen=True, slots=True)
class DocumentSummary:
    start_date: date
    end_date: date
    document_count: int
    grand_total_cents: int
    total_tax_cents: int
    total_discount_cents: int

    @property
    def grand_total_display(self) -> str:
        return format_cents(self.grand_total_cents)

    @property
    def total_tax_display(self) -> str:
        return format_cents(self.total_tax_cents)

    @property
    def total_discount_display(self) -> str:
        return format_cents(self.total_discount_cents)


class LineSnapshotTarget(Protocol):
    subtotal_cents: int
    discount_cents: int
    discounted_subtotal_cents: int
    tax_cents: int
    line_total_cents: int


class DocumentSnapshotTarget(Protocol):
    subtotal_cents: int
    total_discount_cents: int
    total_tax_cents: int
    grand_total_cents: int


def _require_string(value: object, *, label: str) -> str:
    if not isinstance(value, str):
        raise CalculationError(f"{label} must be supplied as a string")
    normalized = value.strip()
    if not normalized:
        raise CalculationError(f"{label} is required")
    return normalized


def _bounded_cents(value: int, *, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise CalculationError(f"{label} must be integer cents")
    if not 0 <= value <= MAX_MONEY_CENTS:
        raise CalculationError(f"{label} is outside the supported money range")
    return value


def _bounded_percent(value: Decimal, *, label: str) -> Decimal:
    if not isinstance(value, Decimal) or not value.is_finite():
        raise CalculationError(f"{label} must be an exact decimal")
    if not Decimal("0") <= value <= MAX_PERCENT:
        raise CalculationError(f"{label} must be between 0 and 100")
    if value.as_tuple().exponent < -4:
        raise CalculationError(f"{label} accepts at most four decimal places")
    return value


def parse_money_to_cents(value: str) -> int:
    """Parse a nonnegative decimal string with at most two fractional digits."""
    normalized = _require_string(value, label="Money")
    if _MONEY_PATTERN.fullmatch(normalized) is None:
        raise CalculationError("Money must be a nonnegative decimal with at most two decimals")
    try:
        cents = int(Decimal(normalized) * _HUNDRED)
    except (InvalidOperation, ValueError) as error:
        raise CalculationError("Money is not a valid decimal") from error
    return _bounded_cents(cents, label="Money")


def parse_percent(value: str) -> Decimal:
    """Parse an exact percentage string in the inclusive range 0 through 100."""
    normalized = _require_string(value, label="Percentage")
    if _PERCENT_PATTERN.fullmatch(normalized) is None:
        raise CalculationError(
            "Percentage must be a nonnegative decimal with at most four decimals"
        )
    try:
        percentage = Decimal(normalized)
    except InvalidOperation as error:
        raise CalculationError("Percentage is not a valid decimal") from error
    return _bounded_percent(percentage, label="Percentage")


def round_decimal_to_cents(value: Decimal) -> int:
    """Round a Decimal number of cents to the nearest cent, midpoint away from zero."""
    if not isinstance(value, Decimal) or not value.is_finite():
        raise CalculationError("A finite Decimal value is required for rounding")
    try:
        return int(value.quantize(_ONE_CENT, rounding=ROUND_HALF_UP))
    except InvalidOperation as error:
        raise CalculationError("Value cannot be rounded safely") from error


def calculate_line(
    *,
    quantity: int,
    unit_price_cents: int,
    fixed_discount_cents: int | None = None,
    discount_percent: Decimal | None = None,
    tax_percent: Decimal = Decimal("0"),
) -> LineCalculation:
    """Calculate one line, rounding discount and tax independently per line."""
    if isinstance(quantity, bool) or not isinstance(quantity, int):
        raise CalculationError("Quantity must be an integer")
    if not 1 <= quantity <= MAX_QUANTITY:
        raise CalculationError(f"Quantity must be between 1 and {MAX_QUANTITY}")

    unit_price_cents = _bounded_cents(unit_price_cents, label="Unit price")
    tax_percent = _bounded_percent(tax_percent, label="Tax percentage")
    if fixed_discount_cents is not None and discount_percent is not None:
        raise CalculationError("Choose either a fixed or percentage discount, not both")

    subtotal_cents = _bounded_cents(quantity * unit_price_cents, label="Line subtotal")
    if fixed_discount_cents is not None:
        discount_cents = _bounded_cents(fixed_discount_cents, label="Fixed discount")
    elif discount_percent is not None:
        discount_percent = _bounded_percent(discount_percent, label="Discount percentage")
        discount_cents = round_decimal_to_cents(
            Decimal(subtotal_cents) * discount_percent / _HUNDRED
        )
    else:
        discount_cents = 0

    if discount_cents > subtotal_cents:
        raise CalculationError("Discount cannot exceed the line subtotal")

    discounted_subtotal_cents = subtotal_cents - discount_cents
    tax_cents = round_decimal_to_cents(Decimal(discounted_subtotal_cents) * tax_percent / _HUNDRED)
    line_total_cents = discounted_subtotal_cents + tax_cents

    return LineCalculation(
        subtotal_cents=_bounded_cents(subtotal_cents, label="Line subtotal"),
        discount_cents=_bounded_cents(discount_cents, label="Line discount"),
        discounted_subtotal_cents=_bounded_cents(
            discounted_subtotal_cents, label="Discounted subtotal"
        ),
        tax_cents=_bounded_cents(tax_cents, label="Line tax"),
        line_total_cents=_bounded_cents(line_total_cents, label="Line total"),
    )


def calculate_document(lines: Iterable[LineCalculation]) -> DocumentCalculation:
    """Sum authoritative, already-rounded line components into document totals."""
    subtotal_cents = 0
    total_discount_cents = 0
    total_tax_cents = 0
    grand_total_cents = 0

    for line in lines:
        if not isinstance(line, LineCalculation):
            raise CalculationError("Document calculations require line calculation values")
        subtotal_cents += line.subtotal_cents
        total_discount_cents += line.discount_cents
        total_tax_cents += line.tax_cents
        grand_total_cents += line.line_total_cents

    return DocumentCalculation(
        subtotal_cents=_bounded_cents(subtotal_cents, label="Document subtotal"),
        total_discount_cents=_bounded_cents(total_discount_cents, label="Document discount"),
        total_tax_cents=_bounded_cents(total_tax_cents, label="Document tax"),
        grand_total_cents=_bounded_cents(grand_total_cents, label="Document total"),
    )


def apply_line_snapshot(target: LineSnapshotTarget, result: LineCalculation) -> None:
    """Copy one calculation into a line model without saving it."""
    target.subtotal_cents = result.subtotal_cents
    target.discount_cents = result.discount_cents
    target.discounted_subtotal_cents = result.discounted_subtotal_cents
    target.tax_cents = result.tax_cents
    target.line_total_cents = result.line_total_cents


def apply_document_snapshot(target: DocumentSnapshotTarget, result: DocumentCalculation) -> None:
    """Copy aggregate values into a document model without saving it."""
    target.subtotal_cents = result.subtotal_cents
    target.total_discount_cents = result.total_discount_cents
    target.total_tax_cents = result.total_tax_cents
    target.grand_total_cents = result.grand_total_cents


def validate_date_range(start_date: date, end_date: date) -> None:
    """Validate an inclusive, bounded calendar-date range."""
    if not isinstance(start_date, date) or not isinstance(end_date, date):
        raise CalculationError("Start and end must be calendar dates.")
    if start_date > end_date:
        raise CalculationError("End date must be on or after start date.")
    if (end_date - start_date).days + 1 > 366:
        raise CalculationError("Date range cannot exceed 366 days.")


def summarize_documents(owner_id: str, start_date: date, end_date: date) -> DocumentSummary:
    """Aggregate stored snapshots for one owner's finalized documents in one query."""
    from pricing.models import Document

    validate_date_range(start_date, end_date)
    values = Document.objects.filter(
        owner_id=owner_id,
        status=Document.Status.FINALIZED,
        issue_date__range=(start_date, end_date),
    ).aggregate(
        document_count=Count("id"),
        grand_total_cents=Sum("grand_total_cents", default=0),
        total_tax_cents=Sum("total_tax_cents", default=0),
        total_discount_cents=Sum("total_discount_cents", default=0),
    )
    return DocumentSummary(start_date=start_date, end_date=end_date, **values)


class DocumentNotFound(Exception):
    """No document belongs to the requested owner and identifier."""


class LineNotFound(Exception):
    """No line belongs to the requested owned document."""


class ImmutableDocument(Exception):
    """Only draft documents can be mutated."""


class EmptyDocument(Exception):
    """A document needs at least one line before finalization."""


class DocumentNotFinalized(Exception):
    """Only a finalized document can be used as a duplication source."""


def get_owned_document(owner_id: str, document_id: int, *, for_update: bool = False):
    """Resolve by owner and identifier together so cross-owner access looks absent."""
    from pricing.models import Document

    queryset = Document.objects
    if for_update:
        queryset = queryset.select_for_update()
    try:
        return queryset.get(owner_id=owner_id, pk=document_id)
    except Document.DoesNotExist as error:
        raise DocumentNotFound from error


def assert_draft(document) -> None:
    """Enforce the lifecycle rule inside every mutation service."""
    from pricing.models import Document

    if document.status != Document.Status.DRAFT:
        raise ImmutableDocument("Finalized documents cannot be changed.")


def _save_validated(instance, *, update_fields: list[str] | None = None) -> None:
    try:
        instance.full_clean()
    except ValidationError as error:
        raise CalculationError("The document data is not valid.") from error
    instance.save(update_fields=update_fields)


def _line_calculation(line) -> LineCalculation:
    return calculate_line(
        quantity=line.quantity,
        unit_price_cents=line.unit_price_cents,
        fixed_discount_cents=line.fixed_discount_cents,
        discount_percent=line.discount_percent,
        tax_percent=line.tax_percent,
    )


def recalculate_document(document) -> DocumentCalculation:
    """Refresh every line snapshot, then sum only the rounded line results."""
    assert_draft(document)
    line_results = []
    for line in document.lines.select_for_update().all():
        result = _line_calculation(line)
        apply_line_snapshot(line, result)
        _save_validated(
            line,
            update_fields=[
                "subtotal_cents",
                "discount_cents",
                "discounted_subtotal_cents",
                "tax_cents",
                "line_total_cents",
                "updated_at",
            ],
        )
        line_results.append(result)

    result = calculate_document(line_results)
    apply_document_snapshot(document, result)
    _save_validated(
        document,
        update_fields=[
            "subtotal_cents",
            "total_discount_cents",
            "total_tax_cents",
            "grand_total_cents",
            "updated_at",
        ],
    )
    return result


@transaction.atomic
def create_document(owner_id: str, data: Mapping[str, object]):
    from pricing.models import Document

    document = Document(
        owner_id=owner_id,
        title=data["title"],
        customer_name=data["customer_name"],
        issue_date=data["issue_date"],
    )
    _save_validated(document)
    return document


@transaction.atomic
def update_document(owner_id: str, document_id: int, data: Mapping[str, object]):
    document = get_owned_document(owner_id, document_id, for_update=True)
    assert_draft(document)
    document.title = data["title"]
    document.customer_name = data["customer_name"]
    document.issue_date = data["issue_date"]
    _save_validated(document)
    return document


def _apply_line_inputs(line, data: Mapping[str, object]) -> None:
    line.description = data["description"]
    line.quantity = data["quantity"]
    line.unit_price_cents = data["unit_price_cents"]
    line.fixed_discount_cents = data.get("fixed_discount_cents")
    line.discount_percent = data.get("discount_percent_value")
    line.tax_percent = data["tax_percent_value"]


@transaction.atomic
def add_line(owner_id: str, document_id: int, data: Mapping[str, object]):
    from pricing.models import LineItem

    document = get_owned_document(owner_id, document_id, for_update=True)
    assert_draft(document)
    position = (document.lines.aggregate(last=Max("position"))["last"] or 0) + 1
    line = LineItem(document=document, position=position)
    _apply_line_inputs(line, data)
    result = _line_calculation(line)
    apply_line_snapshot(line, result)
    _save_validated(line)
    recalculate_document(document)
    return line


@transaction.atomic
def update_line(owner_id: str, document_id: int, line_id: int, data: Mapping[str, object]):
    from pricing.models import LineItem

    document = get_owned_document(owner_id, document_id, for_update=True)
    assert_draft(document)
    try:
        line = document.lines.select_for_update().get(pk=line_id)
    except LineItem.DoesNotExist as error:
        raise LineNotFound from error
    _apply_line_inputs(line, data)
    result = _line_calculation(line)
    apply_line_snapshot(line, result)
    _save_validated(line)
    recalculate_document(document)
    return line


@transaction.atomic
def remove_line(owner_id: str, document_id: int, line_id: int) -> None:
    from pricing.models import LineItem

    document = get_owned_document(owner_id, document_id, for_update=True)
    assert_draft(document)
    try:
        line = document.lines.select_for_update().get(pk=line_id)
    except LineItem.DoesNotExist as error:
        raise LineNotFound from error
    line.delete()
    recalculate_document(document)


@transaction.atomic
def delete_document(owner_id: str, document_id: int) -> None:
    document = get_owned_document(owner_id, document_id, for_update=True)
    assert_draft(document)
    document.delete()


@transaction.atomic
def finalize_document(owner_id: str, document_id: int):
    """Recalculate and atomically freeze one owned draft document."""
    from pricing.models import Document

    document = get_owned_document(owner_id, document_id, for_update=True)
    assert_draft(document)
    if not document.lines.exists():
        raise EmptyDocument("Add at least one line before finalizing.")
    recalculate_document(document)
    document.status = Document.Status.FINALIZED
    _save_validated(document, update_fields=["status", "updated_at"])
    return document


@transaction.atomic
def duplicate_document(owner_id: str, document_id: int):
    """Copy one owned finalized document into an independent draft."""
    from pricing.models import Document, LineItem

    source = get_owned_document(owner_id, document_id, for_update=True)
    if source.status != Document.Status.FINALIZED:
        raise DocumentNotFinalized("Only finalized documents can be duplicated.")

    duplicate = Document(
        owner_id=owner_id,
        title=f"Copy of {source.title}"[:200],
        customer_name=source.customer_name,
        issue_date=source.issue_date,
        status=Document.Status.DRAFT,
    )
    _save_validated(duplicate)

    for source_line in source.lines.select_for_update().all():
        line = LineItem(
            document=duplicate,
            position=source_line.position,
            description=source_line.description,
            quantity=source_line.quantity,
            unit_price_cents=source_line.unit_price_cents,
            fixed_discount_cents=source_line.fixed_discount_cents,
            discount_percent=source_line.discount_percent,
            tax_percent=source_line.tax_percent,
        )
        apply_line_snapshot(line, _line_calculation(line))
        _save_validated(line)

    recalculate_document(duplicate)
    return duplicate
