import { z } from "zod";
import { getAuthSession } from "../auth.server";
import { actualIntentSchema } from "../features/actuals.schema";
import { createActual, deleteActual, listActualsForMonth, updateActual } from "../features/actuals.server";
import { categoryIntentSchema } from "../features/categories.schema";
import { createCategory, deleteUnusedCategory, listCategories, renameCategory } from "../features/categories.server";
import { statusForError, toActionError } from "../features/errors.server";
import { listMonthLocks, lockMonth } from "../features/locks.server";
import { planFormSchema } from "../features/plans.schema";
import { listPlansForMonth, upsertPlan } from "../features/plans.server";
import { getReport } from "../features/reports.server";
import { validateReportRange } from "../features/reports.schema";
import { databaseDateToMonth, monthSchema } from "../features/shared.schema";

type Params = { resource?: string; id?: string };

function responseHeaders(authHeaders?: Headers) {
  const headers = new Headers(authHeaders);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Vary", "Cookie, Origin, Sec-Fetch-Site");
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}

function json(data: unknown, status = 200, authHeaders?: Headers, extra?: HeadersInit) {
  const headers = responseHeaders(authHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (extra) new Headers(extra).forEach((value, key) => headers.set(key, value));
  return new Response(JSON.stringify(data), { status, headers });
}

function apiError(code: string, message: string, status: number, headers?: Headers, fieldErrors?: Record<string, string[]>, extra?: HeadersInit) {
  return json({ ok: false, error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } }, status, headers, extra);
}

async function authenticate(request: Request) {
  try {
    return await getAuthSession(request);
  } catch {
    return null;
  }
}

function allowed(resource: string | undefined, id: string | undefined) {
  if (resource === "categories") return id ? "PATCH, DELETE, OPTIONS" : "GET, HEAD, POST, OPTIONS";
  if (resource === "plans") return id ? "PUT, OPTIONS" : "GET, HEAD, OPTIONS";
  if (resource === "actuals") return id ? "PATCH, DELETE, OPTIONS" : "GET, HEAD, POST, OPTIONS";
  if (resource === "locks") return id ? "PUT, OPTIONS" : "GET, HEAD, OPTIONS";
  if (resource === "report" && !id) return "GET, HEAD, OPTIONS";
  return null;
}

function methodNotAllowed(resource: string | undefined, id: string | undefined, headers?: Headers) {
  const allow = allowed(resource, id);
  if (!allow) return apiError("NOT_FOUND", "API resource not found.", 404, headers);
  return apiError("METHOD_NOT_ALLOWED", "Method not allowed.", 405, headers, undefined, { Allow: allow });
}

async function requireApiUser(request: Request) {
  const session = await authenticate(request);
  if (!session) return { response: apiError("SERVICE_UNAVAILABLE", "Authentication is temporarily unavailable.", 503) } as const;
  if (!session.user) return { response: apiError("UNAUTHENTICATED", "Authentication is required.", 401, session.headers) } as const;
  return { user: session.user, headers: session.headers } as const;
}

function validateUnsafeOrigin(request: Request, headers?: Headers) {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") {
    return apiError("FORBIDDEN", "Cross-origin mutation rejected.", 403, headers);
  }
  const origin = request.headers.get("origin");
  if (origin && (origin === "null" || origin !== new URL(request.url).origin)) {
    return apiError("FORBIDDEN", "Cross-origin mutation rejected.", 403, headers);
  }
  return null;
}

async function readJson(request: Request, headers: Headers) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return { response: apiError("UNSUPPORTED_MEDIA_TYPE", "Use application/json.", 415, headers) } as const;
  }
  try {
    return { value: await request.json() } as const;
  } catch {
    return { response: apiError("VALIDATION", "Request body must be valid JSON.", 400, headers) } as const;
  }
}

function validation(error: z.ZodError, headers: Headers) {
  return apiError("VALIDATION", "Please correct the submitted details.", 400, headers, z.flattenError(error).fieldErrors);
}

export async function loader({ request, params }: { request: Request; params: Params }) {
  const auth = await requireApiUser(request);
  if ("response" in auth) return auth.response;
  const { resource, id } = params;
  if (!allowed(resource, id)) return apiError("NOT_FOUND", "API resource not found.", 404, auth.headers);
  if (id) return methodNotAllowed(resource, id, auth.headers);
  const url = new URL(request.url);
  try {
    if (resource === "categories") return json({ ok: true, data: { categories: await listCategories(auth.user.id) } }, 200, auth.headers);
    if (resource === "plans") {
      const parsed = monthSchema.safeParse(url.searchParams.get("month"));
      if (!parsed.success) return validation(parsed.error, auth.headers);
      return json({ ok: true, data: { plans: await listPlansForMonth(auth.user.id, parsed.data) } }, 200, auth.headers);
    }
    if (resource === "actuals") {
      const parsed = monthSchema.safeParse(url.searchParams.get("month"));
      if (!parsed.success) return validation(parsed.error, auth.headers);
      const rows = await listActualsForMonth(auth.user.id, parsed.data);
      return json({ ok: true, data: { actuals: rows.map((row) => ({ ...row, month: databaseDateToMonth(row.month) })) } }, 200, auth.headers);
    }
    if (resource === "locks") {
      const range = z.object({ start: monthSchema, end: monthSchema }).safeParse(Object.fromEntries(url.searchParams));
      if (!range.success) return validation(range.error, auth.headers);
      return json({ ok: true, data: { locks: await listMonthLocks(auth.user.id, range.data.start, range.data.end) } }, 200, auth.headers);
    }
    if (resource === "report") {
      const parsedRange = z.object({ start: monthSchema, end: monthSchema }).safeParse(Object.fromEntries(url.searchParams));
      if (!parsedRange.success) return validation(parsedRange.error, auth.headers);
      const range = validateReportRange(parsedRange.data.start, parsedRange.data.end, parsedRange.data.start);
      return json({ ok: true, data: { report: await getReport(auth.user.id, range) } }, 200, auth.headers);
    }
    return methodNotAllowed(resource, id, auth.headers);
  } catch (error) {
    const result = toActionError(error);
    return json(result, statusForError(result.error.code), auth.headers);
  }
}

export async function action({ request, params }: { request: Request; params: Params }) {
  const auth = await requireApiUser(request);
  if ("response" in auth) return auth.response;
  const { resource, id } = params;
  const allow = allowed(resource, id);
  if (!allow) return apiError("NOT_FOUND", "API resource not found.", 404, auth.headers);
  if (request.method === "OPTIONS") {
    const headers = responseHeaders(auth.headers);
    headers.set("Allow", allow);
    return new Response(null, { status: 204, headers });
  }
  if (!allow.split(", ").includes(request.method)) return methodNotAllowed(resource, id, auth.headers);
  const rejected = validateUnsafeOrigin(request, auth.headers);
  if (rejected) return rejected;
  try {
    let body: unknown = {};
    if (!(resource === "categories" && request.method === "DELETE") && !(resource === "actuals" && request.method === "DELETE") && resource !== "locks") {
      const parsedBody = await readJson(request, auth.headers);
      if ("response" in parsedBody) return parsedBody.response;
      body = parsedBody.value;
    }
    if (resource === "categories") {
      const candidate = request.method === "POST" ? { intent: "create", ...(body as object) } : request.method === "PATCH" ? { intent: "rename", id, ...(body as object) } : { intent: "delete", id };
      const parsed = categoryIntentSchema.safeParse(candidate);
      if (!parsed.success) return validation(parsed.error, auth.headers);
      if (parsed.data.intent === "create") {
        const category = await createCategory(auth.user.id, parsed.data.name);
        return json({ ok: true, data: { category } }, 201, auth.headers, { Location: `/api/categories/${category.id}` });
      }
      if (parsed.data.intent === "rename") return json({ ok: true, data: { category: await renameCategory(auth.user.id, parsed.data.id, parsed.data.name) } }, 200, auth.headers);
      await deleteUnusedCategory(auth.user.id, parsed.data.id);
      return new Response(null, { status: 204, headers: responseHeaders(auth.headers) });
    }
    if (resource === "plans") {
      const parsed = planFormSchema.safeParse({ intent: "save-plan", categoryId: id, ...(body as object) });
      if (!parsed.success) return validation(parsed.error, auth.headers);
      const plan = await upsertPlan(auth.user.id, parsed.data);
      return json({ ok: true, data: { plan: { ...plan, month: databaseDateToMonth(plan.month) } } }, 200, auth.headers);
    }
    if (resource === "actuals") {
      const candidate = request.method === "POST" ? { intent: "create-actual", ...(body as object), note: (body as { note?: string }).note ?? "" } : request.method === "PATCH" ? { intent: "update-actual", id, ...(body as object), note: (body as { note?: string }).note ?? "" } : { intent: "delete-actual", id };
      const parsed = actualIntentSchema.safeParse(candidate);
      if (!parsed.success) return validation(parsed.error, auth.headers);
      if (parsed.data.intent === "create-actual") {
        const entry = await createActual(auth.user.id, parsed.data);
        return json({ ok: true, data: { actual: { ...entry, month: databaseDateToMonth(entry.month) } } }, 201, auth.headers, { Location: `/api/actuals/${entry.id}` });
      }
      if (parsed.data.intent === "update-actual") {
        const { entry } = await updateActual(auth.user.id, parsed.data);
        return json({ ok: true, data: { actual: { ...entry, month: databaseDateToMonth(entry.month) } } }, 200, auth.headers);
      }
      await deleteActual(auth.user.id, parsed.data.id);
      return new Response(null, { status: 204, headers: responseHeaders(auth.headers) });
    }
    if (resource === "locks" && id) {
      const parsed = monthSchema.safeParse(id);
      if (!parsed.success) return validation(parsed.error, auth.headers);
      const result = await lockMonth(auth.user.id, parsed.data);
      return json({ ok: true, data: { lock: { month: parsed.data, lockedAt: result.lockedAt } } }, result.created ? 201 : 200, auth.headers);
    }
    return methodNotAllowed(resource, id, auth.headers);
  } catch (error) {
    const result = toActionError(error);
    return json(result, statusForError(result.error.code), auth.headers);
  }
}
