from dataclasses import dataclass
from decimal import Decimal

import pytest

from pricing.services import (
    MAX_MONEY_CENTS,
    CalculationError,
    DocumentCalculation,
    LineCalculation,
    apply_document_snapshot,
    apply_line_snapshot,
    calculate_document,
    calculate_line,
    parse_money_to_cents,
    parse_percent,
    round_decimal_to_cents,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("0", 0), ("0.01", 1), ("12.3", 1230), (" 001.20 ", 120)],
)
def test_parse_money_to_cents(raw, expected):
    assert parse_money_to_cents(raw) == expected


@pytest.mark.parametrize(
    "raw",
    ["", "-1", "1.001", "1e2", "NaN", "Infinity", ".50", 1, 1.2],
)
def test_parse_money_rejects_inexact_or_unsafe_values(raw):
    with pytest.raises(CalculationError):
        parse_money_to_cents(raw)


def test_parse_money_rejects_values_above_storage_policy():
    with pytest.raises(CalculationError):
        parse_money_to_cents(str(MAX_MONEY_CENTS))


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("0", Decimal("0")), ("8.25", Decimal("8.25")), ("100.0000", Decimal("100.0000"))],
)
def test_parse_percent(raw, expected):
    assert parse_percent(raw) == expected


@pytest.mark.parametrize("raw", ["-0.1", "100.0001", "5.12345", "1e1", "NaN", 5])
def test_parse_percent_rejects_invalid_values(raw):
    with pytest.raises(CalculationError):
        parse_percent(raw)


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (Decimal("1.499"), 1),
        (Decimal("1.5"), 2),
        (Decimal("2.5"), 3),
        (Decimal("-1.5"), -2),
    ],
)
def test_rounding_is_half_up(value, expected):
    assert round_decimal_to_cents(value) == expected


def test_supplied_three_line_example():
    lines = [
        calculate_line(
            quantity=2,
            unit_price_cents=10_000,
            fixed_discount_cents=2_000,
            tax_percent=Decimal("5"),
        ),
        calculate_line(
            quantity=1,
            unit_price_cents=5_000,
            tax_percent=Decimal("5"),
        ),
        calculate_line(
            quantity=1,
            unit_price_cents=20_000,
            discount_percent=Decimal("10"),
        ),
    ]

    assert lines[0] == LineCalculation(20_000, 2_000, 18_000, 900, 18_900)
    assert calculate_document(lines) == DocumentCalculation(45_000, 4_000, 1_150, 42_150)


def test_rounding_happens_per_line_before_document_sum():
    lines = [
        calculate_line(quantity=1, unit_price_cents=1, tax_percent=Decimal("50")),
        calculate_line(quantity=1, unit_price_cents=1, tax_percent=Decimal("50")),
    ]
    assert [line.tax_cents for line in lines] == [1, 1]
    assert calculate_document(lines).total_tax_cents == 2


@pytest.mark.parametrize(
    "kwargs",
    [
        {"quantity": 0, "unit_price_cents": 100},
        {"quantity": 1, "unit_price_cents": -1},
        {
            "quantity": 1,
            "unit_price_cents": 100,
            "fixed_discount_cents": 1,
            "discount_percent": Decimal("1"),
        },
        {"quantity": 1, "unit_price_cents": 100, "fixed_discount_cents": 101},
        {"quantity": 1, "unit_price_cents": 100, "tax_percent": Decimal("100.1")},
        {"quantity": 2, "unit_price_cents": MAX_MONEY_CENTS},
    ],
)
def test_calculate_line_rejects_invalid_shapes_and_overflow(kwargs):
    with pytest.raises(CalculationError):
        calculate_line(**kwargs)


def test_calculate_document_rejects_aggregate_overflow():
    maximum = LineCalculation(
        MAX_MONEY_CENTS,
        0,
        MAX_MONEY_CENTS,
        0,
        MAX_MONEY_CENTS,
    )
    with pytest.raises(CalculationError):
        calculate_document([maximum, maximum])


def test_empty_document_is_zero_and_snapshot_helpers_do_not_save():
    @dataclass
    class Target:
        subtotal_cents: int = -1
        discount_cents: int = -1
        discounted_subtotal_cents: int = -1
        tax_cents: int = -1
        line_total_cents: int = -1
        total_discount_cents: int = -1
        total_tax_cents: int = -1
        grand_total_cents: int = -1

    line_result = calculate_line(quantity=1, unit_price_cents=100)
    document_result = calculate_document([])
    target = Target()

    apply_line_snapshot(target, line_result)
    apply_document_snapshot(target, document_result)

    assert target.line_total_cents == 100
    assert target.grand_total_cents == 0
