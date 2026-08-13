"""Persistence models for owned pricing documents and line snapshots."""

from django.db import models
from django.db.models import Q

from pricing.services import MAX_MONEY_CENTS, MAX_QUANTITY, format_cents


def _money_check(field: str) -> Q:
    return Q(**{f"{field}__gte": 0, f"{field}__lte": MAX_MONEY_CENTS})


class Document(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        FINALIZED = "finalized", "Finalized"

    owner_id = models.CharField(max_length=255)
    title = models.CharField(max_length=200)
    customer_name = models.CharField(max_length=200)
    issue_date = models.DateField()
    status = models.CharField(max_length=10, choices=Status, default=Status.DRAFT)
    subtotal_cents = models.BigIntegerField(default=0, editable=False)
    total_discount_cents = models.BigIntegerField(default=0, editable=False)
    total_tax_cents = models.BigIntegerField(default=0, editable=False)
    grand_total_cents = models.BigIntegerField(default=0, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=["owner_id", "-created_at"], name="doc_owner_created_idx"),
            models.Index(fields=["owner_id", "status", "issue_date"], name="doc_owner_report_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["draft", "finalized"]), name="doc_valid_status"
            ),
            models.CheckConstraint(
                condition=_money_check("subtotal_cents"), name="doc_subtotal_range"
            ),
            models.CheckConstraint(
                condition=_money_check("total_discount_cents"), name="doc_discount_range"
            ),
            models.CheckConstraint(condition=_money_check("total_tax_cents"), name="doc_tax_range"),
            models.CheckConstraint(
                condition=_money_check("grand_total_cents"), name="doc_total_range"
            ),
        ]

    def __str__(self) -> str:
        return self.title

    @property
    def subtotal_display(self) -> str:
        return format_cents(self.subtotal_cents)

    @property
    def total_discount_display(self) -> str:
        return format_cents(self.total_discount_cents)

    @property
    def total_tax_display(self) -> str:
        return format_cents(self.total_tax_cents)

    @property
    def grand_total_display(self) -> str:
        return format_cents(self.grand_total_cents)


class LineItem(models.Model):
    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="lines")
    position = models.PositiveIntegerField()
    description = models.CharField(max_length=500)
    quantity = models.PositiveIntegerField()
    unit_price_cents = models.BigIntegerField()
    fixed_discount_cents = models.BigIntegerField(blank=True, null=True)
    discount_percent = models.DecimalField(max_digits=7, decimal_places=4, blank=True, null=True)
    tax_percent = models.DecimalField(max_digits=7, decimal_places=4, default=0)
    subtotal_cents = models.BigIntegerField(default=0, editable=False)
    discount_cents = models.BigIntegerField(default=0, editable=False)
    discounted_subtotal_cents = models.BigIntegerField(default=0, editable=False)
    tax_cents = models.BigIntegerField(default=0, editable=False)
    line_total_cents = models.BigIntegerField(default=0, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(fields=["document", "position"], name="line_unique_position"),
            models.CheckConstraint(condition=Q(position__gte=1), name="line_position_gte_1"),
            models.CheckConstraint(
                condition=Q(quantity__gte=1, quantity__lte=MAX_QUANTITY),
                name="line_quantity_range",
            ),
            models.CheckConstraint(
                condition=_money_check("unit_price_cents"), name="line_unit_price_range"
            ),
            models.CheckConstraint(
                condition=Q(fixed_discount_cents__isnull=True)
                | _money_check("fixed_discount_cents"),
                name="line_fixed_discount_range",
            ),
            models.CheckConstraint(
                condition=Q(discount_percent__isnull=True)
                | Q(discount_percent__gte=0, discount_percent__lte=100),
                name="line_discount_percent_range",
            ),
            models.CheckConstraint(
                condition=Q(tax_percent__gte=0, tax_percent__lte=100),
                name="line_tax_percent_range",
            ),
            models.CheckConstraint(
                condition=Q(fixed_discount_cents__isnull=True) | Q(discount_percent__isnull=True),
                name="line_one_discount_type",
            ),
            models.CheckConstraint(
                condition=_money_check("subtotal_cents"), name="line_subtotal_range"
            ),
            models.CheckConstraint(
                condition=_money_check("discount_cents"), name="line_discount_range"
            ),
            models.CheckConstraint(
                condition=_money_check("discounted_subtotal_cents"),
                name="line_discounted_range",
            ),
            models.CheckConstraint(condition=_money_check("tax_cents"), name="line_tax_range"),
            models.CheckConstraint(
                condition=_money_check("line_total_cents"), name="line_total_range"
            ),
        ]

    def __str__(self) -> str:
        return self.description

    @property
    def subtotal_display(self) -> str:
        return format_cents(self.subtotal_cents)

    @property
    def discount_display(self) -> str:
        return format_cents(self.discount_cents)

    @property
    def tax_display(self) -> str:
        return format_cents(self.tax_cents)

    @property
    def line_total_display(self) -> str:
        return format_cents(self.line_total_cents)
