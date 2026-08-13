"""Explicit Django Ninja contract for pricing document CRUD."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from django.http import HttpRequest, HttpResponse
from ninja import Field, NinjaAPI, Query, Schema, Status
from ninja.errors import AuthenticationError
from pydantic import ConfigDict, StrictInt, StrictStr, model_validator

from pricing.auth import (
    AuthServiceUnavailable,
    BetterAuthBearerOrCookie,
    copy_set_cookie_headers,
)
from pricing.models import Document
from pricing.services import (
    MAX_QUANTITY,
    CalculationError,
    DocumentNotFinalized,
    DocumentNotFound,
    EmptyDocument,
    ImmutableDocument,
    LineNotFound,
    add_line,
    calculate_line,
    create_document,
    delete_document,
    duplicate_document,
    finalize_document,
    get_owned_document,
    parse_money_to_cents,
    parse_percent,
    remove_line,
    summarize_documents,
    update_document,
    update_line,
    validate_date_range,
)


class InputSchema(Schema):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class DocumentInput(InputSchema):
    title: Annotated[StrictStr, Field(min_length=1, max_length=200)]
    customer_name: Annotated[StrictStr, Field(min_length=1, max_length=200)]
    issue_date: date


class NoDiscount(InputSchema):
    kind: Literal["none"]


class FixedDiscount(InputSchema):
    kind: Literal["fixed"]
    amount: StrictStr

    @model_validator(mode="after")
    def valid_amount(self):
        parse_money_to_cents(self.amount)
        return self


class PercentDiscount(InputSchema):
    kind: Literal["percent"]
    percentage: StrictStr

    @model_validator(mode="after")
    def valid_percentage(self):
        parse_percent(self.percentage)
        return self


DiscountInput = Annotated[NoDiscount | FixedDiscount | PercentDiscount, Field(discriminator="kind")]


class LineInput(InputSchema):
    description: Annotated[StrictStr, Field(min_length=1, max_length=500)]
    quantity: Annotated[StrictInt, Field(ge=1, le=MAX_QUANTITY)]
    unit_price: StrictStr
    discount: DiscountInput
    tax_percent: StrictStr

    @model_validator(mode="after")
    def valid_calculation(self):
        values = line_service_data(self)
        calculate_line(
            quantity=values["quantity"],
            unit_price_cents=values["unit_price_cents"],
            fixed_discount_cents=values["fixed_discount_cents"],
            discount_percent=values["discount_percent_value"],
            tax_percent=values["tax_percent_value"],
        )
        return self


class LineOut(Schema):
    id: int
    position: int
    description: str
    quantity: int
    unit_price_cents: int
    fixed_discount_cents: int | None
    discount_percent: Decimal | None
    tax_percent: Decimal
    subtotal_cents: int
    discount_cents: int
    discounted_subtotal_cents: int
    tax_cents: int
    line_total_cents: int


class DocumentOut(Schema):
    id: int
    title: str
    customer_name: str
    issue_date: date
    status: str
    subtotal_cents: int
    total_discount_cents: int
    total_tax_cents: int
    grand_total_cents: int
    created_at: datetime
    updated_at: datetime
    lines: list[LineOut]


class DateRangeInput(InputSchema):
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def valid_range(self):
        validate_date_range(self.start_date, self.end_date)
        return self


class DocumentSummaryOut(Schema):
    start_date: date
    end_date: date
    document_count: int
    grand_total_cents: int
    total_tax_cents: int
    total_discount_cents: int


def line_service_data(payload: LineInput) -> dict[str, object]:
    fixed_discount_cents = None
    discount_percent = None
    if payload.discount.kind == "fixed":
        fixed_discount_cents = parse_money_to_cents(payload.discount.amount)
    elif payload.discount.kind == "percent":
        discount_percent = parse_percent(payload.discount.percentage)
    return {
        "description": payload.description,
        "quantity": payload.quantity,
        "unit_price_cents": parse_money_to_cents(payload.unit_price),
        "fixed_discount_cents": fixed_discount_cents,
        "discount_percent_value": discount_percent,
        "tax_percent_value": parse_percent(payload.tax_percent),
    }


def document_output(document: Document) -> dict[str, object]:
    return {
        "id": document.id,
        "title": document.title,
        "customer_name": document.customer_name,
        "issue_date": document.issue_date,
        "status": document.status,
        "subtotal_cents": document.subtotal_cents,
        "total_discount_cents": document.total_discount_cents,
        "total_tax_cents": document.total_tax_cents,
        "grand_total_cents": document.grand_total_cents,
        "created_at": document.created_at,
        "updated_at": document.updated_at,
        "lines": list(document.lines.all()),
    }


class PricingAPI(NinjaAPI):
    def create_response(
        self,
        request: HttpRequest,
        data,
        *,
        status: int | None = None,
        temporal_response: HttpResponse | None = None,
    ) -> HttpResponse:
        response = super().create_response(
            request, data, status=status, temporal_response=temporal_response
        )
        copy_set_cookie_headers(response, getattr(request, "better_auth_set_cookie_headers", ()))
        return response


api = PricingAPI(
    title="Multi-Rate Pricing API",
    version="1.0.0",
    auth=BetterAuthBearerOrCookie(),
)


def _error(request: HttpRequest, status: int, detail: str) -> HttpResponse:
    return api.create_response(request, {"detail": detail}, status=status)


@api.exception_handler(AuthenticationError)
def authentication_error(request: HttpRequest, _error_value: AuthenticationError):
    return _error(request, 401, "Authentication required.")


@api.exception_handler(AuthServiceUnavailable)
def auth_service_error(request: HttpRequest, _error_value: AuthServiceUnavailable):
    return _error(request, 503, "Authentication temporarily unavailable.")


@api.exception_handler(DocumentNotFound)
@api.exception_handler(LineNotFound)
def not_found_error(request: HttpRequest, _error_value: Exception):
    return _error(request, 404, "Not found.")


@api.exception_handler(ImmutableDocument)
@api.exception_handler(EmptyDocument)
@api.exception_handler(DocumentNotFinalized)
def immutable_error(request: HttpRequest, error: ImmutableDocument):
    return _error(request, 409, str(error))


@api.exception_handler(CalculationError)
def calculation_error(request: HttpRequest, error: CalculationError):
    return _error(request, 422, str(error))


@api.get("/documents", response=list[DocumentOut], operation_id="list_documents")
def list_documents(request: HttpRequest):
    documents = (
        Document.objects.filter(owner_id=request.auth.id)
        .order_by("-created_at", "-id")
        .prefetch_related("lines")
    )
    return [document_output(document) for document in documents]


@api.post("/documents", response={201: DocumentOut}, operation_id="create_document")
def create_document_endpoint(request: HttpRequest, payload: DocumentInput):
    document = create_document(request.auth.id, payload.model_dump())
    return Status(201, document_output(document))


@api.get("/documents/{document_id}", response=DocumentOut, operation_id="retrieve_document")
def retrieve_document(request: HttpRequest, document_id: int):
    return document_output(get_owned_document(request.auth.id, document_id))


@api.put("/documents/{document_id}", response=DocumentOut, operation_id="update_document")
def update_document_endpoint(request: HttpRequest, document_id: int, payload: DocumentInput):
    document = update_document(request.auth.id, document_id, payload.model_dump())
    return document_output(document)


@api.delete("/documents/{document_id}", response={204: None}, operation_id="delete_document")
def delete_document_endpoint(request: HttpRequest, document_id: int):
    delete_document(request.auth.id, document_id)
    return Status(204, None)


@api.post(
    "/documents/{document_id}/finalize",
    response=DocumentOut,
    operation_id="finalize_document",
)
def finalize_document_endpoint(request: HttpRequest, document_id: int):
    return document_output(finalize_document(request.auth.id, document_id))


@api.post(
    "/documents/{document_id}/duplicate",
    response={201: DocumentOut},
    operation_id="duplicate_document",
)
def duplicate_document_endpoint(request: HttpRequest, document_id: int):
    duplicate = duplicate_document(request.auth.id, document_id)
    return Status(201, document_output(duplicate))


@api.get(
    "/reports/summary",
    response=DocumentSummaryOut,
    operation_id="summarize_documents",
)
def summarize_documents_endpoint(request: HttpRequest, filters: Query[DateRangeInput]):
    return summarize_documents(request.auth.id, filters.start_date, filters.end_date)


@api.post(
    "/documents/{document_id}/lines",
    response={201: DocumentOut},
    operation_id="create_document_line",
)
def create_line_endpoint(request: HttpRequest, document_id: int, payload: LineInput):
    add_line(request.auth.id, document_id, line_service_data(payload))
    document = get_owned_document(request.auth.id, document_id)
    return Status(201, document_output(document))


@api.put(
    "/documents/{document_id}/lines/{line_id}",
    response=DocumentOut,
    operation_id="update_document_line",
)
def update_line_endpoint(request: HttpRequest, document_id: int, line_id: int, payload: LineInput):
    update_line(request.auth.id, document_id, line_id, line_service_data(payload))
    return document_output(get_owned_document(request.auth.id, document_id))


@api.delete(
    "/documents/{document_id}/lines/{line_id}",
    response=DocumentOut,
    operation_id="delete_document_line",
)
def delete_line_endpoint(request: HttpRequest, document_id: int, line_id: int):
    remove_line(request.auth.id, document_id, line_id)
    return document_output(get_owned_document(request.auth.id, document_id))
