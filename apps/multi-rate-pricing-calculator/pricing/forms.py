"""HTML-bound validation for documents and individual line mutations."""

from datetime import date
from decimal import Decimal

from django import forms

from pricing.models import Document, LineItem
from pricing.services import (
    MAX_QUANTITY,
    CalculationError,
    calculate_line,
    parse_money_to_cents,
    parse_percent,
    validate_date_range,
)

_CENTS_PER_UNIT = Decimal("100")


def _display_cents(cents: int) -> str:
    return f"{Decimal(cents) / _CENTS_PER_UNIT:.2f}"


class DocumentForm(forms.ModelForm):
    class Meta:
        model = Document
        fields = ["title", "customer_name", "issue_date"]
        widgets = {"issue_date": forms.DateInput(attrs={"type": "date"})}

    def clean_title(self) -> str:
        return self.cleaned_data["title"].strip()

    def clean_customer_name(self) -> str:
        return self.cleaned_data["customer_name"].strip()


class DateRangeForm(forms.Form):
    start_date = forms.DateField(widget=forms.DateInput(attrs={"type": "date"}))
    end_date = forms.DateField(widget=forms.DateInput(attrs={"type": "date"}))

    def clean(self):
        cleaned = super().clean()
        start = cleaned.get("start_date")
        end = cleaned.get("end_date")
        if isinstance(start, date) and isinstance(end, date):
            try:
                validate_date_range(start, end)
            except CalculationError as error:
                self.add_error("end_date", str(error))
        return cleaned


class LineItemForm(forms.Form):
    DISCOUNT_NONE = "none"
    DISCOUNT_FIXED = "fixed"
    DISCOUNT_PERCENT = "percent"
    DISCOUNT_CHOICES = (
        (DISCOUNT_NONE, "No discount"),
        (DISCOUNT_FIXED, "Fixed amount"),
        (DISCOUNT_PERCENT, "Percentage"),
    )

    description = forms.CharField(max_length=500)
    quantity = forms.IntegerField(min_value=1, max_value=MAX_QUANTITY, initial=1)
    unit_price = forms.CharField(
        max_length=32,
        label="Unit price",
        widget=forms.TextInput(attrs={"inputmode": "decimal"}),
    )
    discount_kind = forms.ChoiceField(choices=DISCOUNT_CHOICES, initial=DISCOUNT_NONE)
    fixed_discount = forms.CharField(
        max_length=32,
        required=False,
        label="Fixed discount",
        widget=forms.TextInput(attrs={"inputmode": "decimal"}),
    )
    discount_percent = forms.CharField(
        max_length=16,
        required=False,
        label="Discount percentage",
        widget=forms.TextInput(attrs={"inputmode": "decimal"}),
    )
    tax_percent = forms.CharField(
        max_length=16,
        initial="0",
        label="Tax percentage",
        widget=forms.TextInput(attrs={"inputmode": "decimal"}),
    )

    def clean_description(self) -> str:
        return self.cleaned_data["description"].strip()

    def clean(self):
        cleaned = super().clean()
        if self.errors:
            return cleaned

        try:
            cleaned["unit_price_cents"] = parse_money_to_cents(cleaned["unit_price"])
        except CalculationError as error:
            self.add_error("unit_price", str(error))

        kind = cleaned.get("discount_kind")
        fixed_raw = cleaned.get("fixed_discount", "").strip()
        percent_raw = cleaned.get("discount_percent", "").strip()
        cleaned["fixed_discount_cents"] = None
        cleaned["discount_percent_value"] = None

        if kind == self.DISCOUNT_FIXED:
            if percent_raw:
                self.add_error("discount_percent", "Leave percentage blank for a fixed discount.")
            try:
                cleaned["fixed_discount_cents"] = parse_money_to_cents(fixed_raw)
            except CalculationError as error:
                self.add_error("fixed_discount", str(error))
        elif kind == self.DISCOUNT_PERCENT:
            if fixed_raw:
                self.add_error("fixed_discount", "Leave fixed discount blank for a percentage.")
            try:
                cleaned["discount_percent_value"] = parse_percent(percent_raw)
            except CalculationError as error:
                self.add_error("discount_percent", str(error))
        elif fixed_raw or percent_raw:
            self.add_error("discount_kind", "Choose the discount type for the value you entered.")

        try:
            cleaned["tax_percent_value"] = parse_percent(cleaned["tax_percent"])
        except CalculationError as error:
            self.add_error("tax_percent", str(error))

        if not self.errors:
            try:
                calculate_line(
                    quantity=cleaned["quantity"],
                    unit_price_cents=cleaned["unit_price_cents"],
                    fixed_discount_cents=cleaned["fixed_discount_cents"],
                    discount_percent=cleaned["discount_percent_value"],
                    tax_percent=cleaned["tax_percent_value"],
                )
            except CalculationError as error:
                self.add_error(None, str(error))
        return cleaned

    @classmethod
    def initial_for(cls, line: LineItem) -> dict[str, object]:
        if line.fixed_discount_cents is not None:
            discount_kind = cls.DISCOUNT_FIXED
        elif line.discount_percent is not None:
            discount_kind = cls.DISCOUNT_PERCENT
        else:
            discount_kind = cls.DISCOUNT_NONE
        return {
            "description": line.description,
            "quantity": line.quantity,
            "unit_price": _display_cents(line.unit_price_cents),
            "discount_kind": discount_kind,
            "fixed_discount": (
                _display_cents(line.fixed_discount_cents)
                if line.fixed_discount_cents is not None
                else ""
            ),
            "discount_percent": line.discount_percent or "",
            "tax_percent": line.tax_percent,
        }
