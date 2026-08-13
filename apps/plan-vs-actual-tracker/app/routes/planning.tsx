import { Form, Link, data, redirect, useFetcher, useLoaderData } from "react-router";
import { CalendarDays, LockKeyhole, Plus, Save, Trash2 } from "lucide-react";
import { z } from "zod";
import { getRequiredUser, requireSameOrigin } from "../auth.server";
import { actualIntentSchema } from "../features/actuals.schema";
import { groupActualsByCategory } from "../features/actuals.grouping";
import {
  createActual,
  deleteActual,
  listActualsForMonth,
  updateActual,
} from "../features/actuals.server";
import { listCategories } from "../features/categories.server";
import { statusForError, toActionError } from "../features/errors.server";
import { isMonthLocked, lockMonth } from "../features/locks.server";
import { centsToInput, planFormSchema } from "../features/plans.schema";
import { listPlansForMonth, upsertPlan } from "../features/plans.server";
import { formatCents, monthSchema } from "../features/shared.schema";

type PlanActionResult =
  | { ok: true; intent: "save-plan" | "create-actual" | "update-actual" | "delete-actual" | "lock-month"; categoryId?: string; actualId?: string }
  | ReturnType<typeof toActionError>;

function currentUtcMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

export function meta() {
  return [{ title: "Planning | Plan vs Actual" }];
}

export async function loader({ request }: { request: Request }) {
  const { user, headers } = await getRequiredUser(request);
  const url = new URL(request.url);
  const rawMonth = url.searchParams.get("month");
  if (!rawMonth) throw redirect(`/planning?month=${currentUtcMonth()}`, { headers });
  const parsedMonth = monthSchema.safeParse(rawMonth);
  if (!parsedMonth.success) {
    throw data({ message: "Month must use the YYYY-MM format." }, { status: 400, headers });
  }
  const [categories, savedPlans, actualEntries, lock] = await Promise.all([
    listCategories(user.id),
    listPlansForMonth(user.id, parsedMonth.data),
    listActualsForMonth(user.id, parsedMonth.data),
    isMonthLocked(user.id, parsedMonth.data),
  ]);
  return data(
    {
      categories,
      savedPlans,
      actualGroups: groupActualsByCategory(actualEntries),
      lock,
      month: parsedMonth.data,
    },
    { headers },
  );
}

export async function action({ request }: { request: Request }) {
  requireSameOrigin(request);
  const { user, headers } = await getRequiredUser(request);
  const values = Object.fromEntries(await request.formData());
  if (values.intent === "lock-month") {
    const lockSchema = z.object({
      intent: z.literal("lock-month"),
      month: monthSchema,
      confirmed: z.literal("yes"),
    });
    const parsedLock = lockSchema.safeParse(values);
    if (!parsedLock.success) {
      return data<PlanActionResult>(
        { ok: false, error: { code: "VALIDATION", message: "Confirm the irreversible month lock." } },
        { status: 400, headers },
      );
    }
    const result = await lockMonth(user.id, parsedLock.data.month);
    return data<PlanActionResult>(
      { ok: true, intent: "lock-month", categoryId: result.month },
      { headers },
    );
  }
  const parsed = values.intent === "save-plan"
    ? planFormSchema.safeParse(values)
    : actualIntentSchema.safeParse(values);
  if (!parsed.success) {
    return data<PlanActionResult>(
      {
        ok: false,
        error: {
          code: "VALIDATION",
          message: "Please correct the submitted details.",
          fieldErrors: z.flattenError(parsed.error as z.ZodError).fieldErrors,
        },
      },
      { status: 400, headers },
    );
  }
  try {
    if (parsed.data.intent === "save-plan") {
      const plan = await upsertPlan(user.id, parsed.data);
      return data<PlanActionResult>(
        { ok: true, intent: "save-plan", categoryId: plan.categoryId },
        { headers },
      );
    }
    if (parsed.data.intent === "create-actual") {
      const entry = await createActual(user.id, parsed.data);
      return data<PlanActionResult>(
        { ok: true, intent: "create-actual", actualId: entry.id },
        { headers },
      );
    }
    if (parsed.data.intent === "update-actual") {
      const result = await updateActual(user.id, parsed.data);
      return data<PlanActionResult>(
        { ok: true, intent: "update-actual", actualId: result.entry.id },
        { headers },
      );
    }
    const result = await deleteActual(user.id, parsed.data.id);
    return data<PlanActionResult>(
      { ok: true, intent: "delete-actual", actualId: result.id },
      { headers },
    );
  } catch (error) {
    const result = toActionError(error);
    return data<PlanActionResult>(result, {
      status: statusForError(result.error.code),
      headers,
    });
  }
}

export default function PlanningPage() {
  const { categories, savedPlans, actualGroups, lock, month } = useLoaderData<typeof loader>();
  const plansByCategory = new Map(savedPlans.map((plan) => [plan.categoryId, plan]));

  return (
    <div className="page-stack">
      <header className="page-header split">
        <div>
          <p className="folio">03 — Monthly ledger</p>
          <h1>Work the month line by line.</h1>
          <p>Set the baseline, record what happened, and leave enough context to explain the difference.</p>
        </div>
        <Form method="get" action="/planning" className="month-form">
          <label>
            <span><CalendarDays aria-hidden="true" />Working month</span>
            <input
              key={month}
              type="month"
              name="month"
              defaultValue={month}
              min="0001-01"
              max="9999-12"
              pattern="[0-9]{4}-(0[1-9]|1[0-2])"
              required
            />
          </label>
          <button className="button-secondary" type="submit">View month</button>
        </Form>
      </header>

      {lock ? (
        <div className="lock-banner" role="status">
          <LockKeyhole aria-hidden="true" />
          <div><strong>{month} is locked</strong><span>Plans and actual entries are read-only. Locked {new Date(lock.lockedAt).toLocaleString()}.</span></div>
        </div>
      ) : (
        <LockMonthForm month={month} />
      )}

      <section className="panel planning-sheet" aria-labelledby="targets-title">
        <div className="panel-heading register-head">
          <div>
            <p className="section-number">Working register</p>
            <h2 id="targets-title">Plan and actual</h2>
          </div>
          <span>{month} · exact cents</span>
        </div>
        {categories.length === 0 ? (
          <div className="empty-state">
            <h3>Categories come first</h3>
            <p>Create at least one category before setting a monthly target.</p>
            <Link className="button-link" to="/categories">Manage categories</Link>
          </div>
        ) : (
          <div className="planning-list">
            {categories.map((category, index) => {
              const saved = plansByCategory.get(category.id);
              const actualGroup = actualGroups[category.id] ?? { entries: [], totalCents: 0 };
              return (
                <div className="planning-category" key={category.id}>
                  <div className="category-summary">
                    <div>
                      <span className="row-number">{String(index + 1).padStart(2, "0")}</span>
                      <h3>{category.name}</h3>
                    </div>
                    <div className="mini-metric">
                      <span>Actual total</span>
                      <strong>{formatCents(actualGroup.totalCents)}</strong>
                    </div>
                  </div>
                {lock ? (
                  <div className="readonly-metric"><span>Target</span><strong>{formatCents(saved?.targetCents ?? 0)}</strong></div>
                ) : <TargetEditor
                  key={`${category.id}-${month}-${saved?.targetCents ?? "new"}`}
                  category={category}
                  month={month}
                  targetCents={saved?.targetCents}
                />}
                  {!lock ? <ActualCreateEditor category={category} month={month} /> : null}
                  {actualGroup.entries.length === 0 ? (
                    <p className="subtle-empty">No actuals recorded. The report will treat this line as $0.00.</p>
                  ) : (
                    <div className="actual-list">
                      {actualGroup.entries.map((entry) =>
                        lock ? (
                          <div className="actual-readonly" key={entry.id}>
                            <strong>{formatCents(entry.amountCents)}</strong><span>{entry.note || "No note"}</span>
                          </div>
                        ) : <ActualEntryEditor
                          key={`${entry.id}-${entry.updatedAt}`}
                          entry={entry}
                          category={category}
                          month={month}
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function LockMonthForm({ month }: { month: string }) {
  const fetcher = useFetcher<PlanActionResult>();
  const busy = fetcher.state !== "idle";
  const error = fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  return (
    <fetcher.Form method="post" className="lock-panel">
      <input type="hidden" name="intent" value="lock-month" />
      <input type="hidden" name="month" value={month} />
      <div>
        <span className="lock-icon"><LockKeyhole aria-hidden="true" /></span>
        <span><strong>Close this month only after reconciliation</strong><p>The lock is permanent and applies to the interface and API.</p></span>
      </div>
      <label className="check-label"><input type="checkbox" name="confirmed" value="yes" required /> I understand this cannot be undone.</label>
      <button className="button-danger" type="submit" disabled={busy}><LockKeyhole aria-hidden="true" />{busy ? "Locking…" : `Lock ${month}`}</button>
      {error ? <p className="field-error" role="alert">{error.message}</p> : null}
    </fetcher.Form>
  );
}

export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult?: PlanActionResult; defaultShouldRevalidate: boolean }) {
  return actionResult && !actionResult.ok && actionResult.error.code === "MONTH_LOCKED"
    ? true
    : defaultShouldRevalidate;
}

function ActualCreateEditor({ category, month }: { category: { id: string; name: string }; month: string }) {
  const fetcher = useFetcher<PlanActionResult>();
  const busy = fetcher.state !== "idle";
  const error = fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  const errorId = `actual-create-${category.id}-error`;
  return (
    <fetcher.Form method="post" className="actual-create-form">
      <input type="hidden" name="intent" value="create-actual" />
      <input type="hidden" name="categoryId" value={category.id} />
      <input type="hidden" name="month" value={month} />
      <label>
        Amount
        <span className="money-input"><span aria-hidden="true">$</span><input name="amount" type="text" inputMode="decimal" maxLength={18} pattern="(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})" placeholder="0.00" required aria-invalid={Boolean(error?.fieldErrors?.amount) || undefined} aria-describedby={error ? errorId : undefined} /></span>
      </label>
      <label>
        Note <span className="optional">Optional</span>
        <input name="note" maxLength={1000} placeholder="What was this spend for?" aria-invalid={Boolean(error?.fieldErrors?.note) || undefined} aria-describedby={error ? errorId : undefined} />
      </label>
      <button type="submit" disabled={busy}><Plus aria-hidden="true" />{busy ? "Adding…" : "Add actual"}</button>
      {error ? <p id={errorId} className="field-error row-error" role="alert">{error.fieldErrors?.amount?.[0] ?? error.fieldErrors?.note?.[0] ?? error.message}</p> : null}
    </fetcher.Form>
  );
}

function ActualEntryEditor({ entry, category, month }: { entry: { id: string; amountCents: number; note: string | null }; category: { id: string; name: string }; month: string }) {
  const fetcher = useFetcher<PlanActionResult>();
  const busy = fetcher.state !== "idle";
  const intent = fetcher.formData?.get("intent");
  const error = fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  const errorId = `actual-${entry.id}-error`;
  return (
    <div className="actual-row">
      <fetcher.Form method="post" className="actual-edit-form">
        <input type="hidden" name="intent" value="update-actual" />
        <input type="hidden" name="id" value={entry.id} />
        <input type="hidden" name="categoryId" value={category.id} />
        <input type="hidden" name="month" value={month} />
        <label><span className="sr-only">Amount for {category.name}</span><span className="money-input"><span aria-hidden="true">$</span><input name="amount" type="text" inputMode="decimal" defaultValue={centsToInput(entry.amountCents)} maxLength={18} required aria-invalid={Boolean(error?.fieldErrors?.amount) || undefined} aria-describedby={error ? errorId : undefined} /></span></label>
        <label><span className="sr-only">Note for {category.name}</span><input name="note" defaultValue={entry.note ?? ""} maxLength={1000} placeholder="Optional note" aria-invalid={Boolean(error?.fieldErrors?.note) || undefined} aria-describedby={error ? errorId : undefined} /></label>
        <button className="button-secondary" type="submit" disabled={busy}><Save aria-hidden="true" />{busy && intent === "update-actual" ? "Saving…" : "Save"}</button>
      </fetcher.Form>
      <fetcher.Form method="post">
        <input type="hidden" name="intent" value="delete-actual" />
        <input type="hidden" name="id" value={entry.id} />
        <button className="button-danger" type="submit" disabled={busy} aria-label={`Delete ${formatCents(entry.amountCents)} actual for ${category.name}`}><Trash2 aria-hidden="true" />{busy && intent === "delete-actual" ? "Deleting…" : "Delete"}</button>
      </fetcher.Form>
      {error ? <p id={errorId} className="field-error row-error" role="alert">{error.fieldErrors?.amount?.[0] ?? error.fieldErrors?.note?.[0] ?? error.message}</p> : null}
    </div>
  );
}

function TargetEditor({
  category,
  month,
  targetCents,
}: {
  category: { id: string; name: string };
  month: string;
  targetCents?: number;
}) {
  const fetcher = useFetcher<PlanActionResult>();
  const busy = fetcher.state !== "idle";
  const error = fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  const errorId = `target-${category.id}-error`;
  return (
    <fetcher.Form method="post" className="target-row">
      <input type="hidden" name="intent" value="save-plan" />
      <input type="hidden" name="categoryId" value={category.id} />
      <input type="hidden" name="month" value={month} />
      <div>
        <strong>{category.name}</strong>
        <small>{targetCents === undefined ? "No target saved" : "Saved target"}</small>
      </div>
      <label>
        <span className="sr-only">Target for {category.name}</span>
        <span className="money-input">
          <span aria-hidden="true">$</span>
          <input
            name="target"
            type="text"
            inputMode="decimal"
            defaultValue={targetCents === undefined ? "" : centsToInput(targetCents)}
            maxLength={18}
            pattern="(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})"
            placeholder="0.00"
            required
            aria-invalid={Boolean(error?.fieldErrors?.target) || undefined}
            aria-describedby={error ? errorId : undefined}
          />
        </span>
      </label>
      <button type="submit" disabled={busy}><Save aria-hidden="true" />{busy ? "Saving…" : "Save target"}</button>
      {error ? <p id={errorId} className="field-error row-error" role="alert">{error.fieldErrors?.target?.[0] ?? error.message}</p> : null}
    </fetcher.Form>
  );
}
