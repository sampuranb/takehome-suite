import { data, useFetcher, useLoaderData } from "react-router";
import { Plus, Save, Trash2 } from "lucide-react";
import { getRequiredUser, requireSameOrigin } from "../auth.server";
import { categoryIntentSchema } from "../features/categories.schema";
import {
  createCategory,
  deleteUnusedCategory,
  listCategories,
  renameCategory,
} from "../features/categories.server";
import { statusForError, toActionError } from "../features/errors.server";

type CategoryActionResult =
  | { ok: true; intent: "create" | "rename" | "delete"; categoryId: string }
  | ReturnType<typeof toActionError>;

export function meta() {
  return [{ title: "Categories | Plan vs Actual" }];
}

export async function loader({ request }: { request: Request }) {
  const { user, headers } = await getRequiredUser(request);
  return data({ categories: await listCategories(user.id) }, { headers });
}

export async function action({ request }: { request: Request }) {
  requireSameOrigin(request);
  const { user, headers } = await getRequiredUser(request);
  const formData = await request.formData();
  const parsed = categoryIntentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return data(
      {
        ok: false,
        error: {
          code: "VALIDATION" as const,
          message: "Please correct the category details.",
          fieldErrors: parsed.error.flatten().fieldErrors,
        },
      },
      { status: 400, headers },
    );
  }

  try {
    const result =
      parsed.data.intent === "create"
        ? await createCategory(user.id, parsed.data.name)
        : parsed.data.intent === "rename"
          ? await renameCategory(user.id, parsed.data.id, parsed.data.name)
          : await deleteUnusedCategory(user.id, parsed.data.id);
    return data<CategoryActionResult>(
      { ok: true, intent: parsed.data.intent, categoryId: result.id },
      { headers },
    );
  } catch (error) {
    const result = toActionError(error);
    return data<CategoryActionResult>(result, {
      status: statusForError(result.error.code),
      headers,
    });
  }
}

export default function CategoriesPage() {
  const { categories } = useLoaderData<typeof loader>();
  const createFetcher = useFetcher<CategoryActionResult>();
  const createBusy = createFetcher.state !== "idle";
  const createError = createFetcher.data && !createFetcher.data.ok ? createFetcher.data.error : null;

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <p className="folio">02 — Categories</p>
          <h1>Build the chart you report against.</h1>
          <p>Category names carry through plans, actual entries, and every month in the report.</p>
        </div>
        <div className="count-seal"><strong>{String(categories.length).padStart(2, "0")}</strong><span>active<br />categories</span></div>
      </header>

      <div className="category-workbench">
        <section className="category-intake" aria-labelledby="new-category-title">
          <div>
            <p className="section-number">New line</p>
            <h2 id="new-category-title">Add a category</h2>
            <p>Use the label you want to read at month-end. Case and repeated spaces do not create duplicates.</p>
          </div>
          <createFetcher.Form method="post" className="category-create-form">
            <input type="hidden" name="intent" value="create" />
            <label>
              Category name
              <input
                name="name"
                required
                maxLength={120}
                placeholder="e.g. Payroll"
                aria-label="Category name"
                aria-invalid={Boolean(createError?.fieldErrors?.name) || undefined}
                aria-describedby={createError ? "create-category-error" : "category-name-hint"}
              />
              <small id="category-name-hint">Up to 120 characters</small>
            </label>
            <button type="submit" disabled={createBusy}><Plus aria-hidden="true" />{createBusy ? "Adding…" : "Add category"}</button>
          </createFetcher.Form>
          {createError ? <p id="create-category-error" className="field-error" role="alert">{createError.fieldErrors?.name?.[0] ?? createError.message}</p> : null}
        </section>

        <section className="category-register" aria-labelledby="category-list-title">
          <div className="register-head">
            <div>
              <p className="section-number">Category register</p>
              <h2 id="category-list-title">Reporting lines</h2>
            </div>
            <span>{categories.length} {categories.length === 1 ? "line" : "lines"}</span>
          </div>
          {categories.length === 0 ? (
            <div className="empty-state register-empty">
              <span aria-hidden="true">—</span>
              <h3>No reporting lines yet</h3>
              <p>Add your first category in the panel beside this register.</p>
            </div>
          ) : (
            <div className="category-list">
              {categories.map((category, index) => <CategoryRow key={category.id} category={category} index={index + 1} />)}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function CategoryRow({ category, index }: { category: { id: string; name: string }; index: number }) {
  const fetcher = useFetcher<CategoryActionResult>();
  const submittedIntent = fetcher.formData?.get("intent");
  const busy = fetcher.state !== "idle";
  const actionError = fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  const errorId = `category-${category.id}-error`;

  return (
    <div className="category-row">
      <span className="row-number" aria-hidden="true">{String(index).padStart(2, "0")}</span>
      <fetcher.Form method="post" className="row-edit-form">
        <input type="hidden" name="intent" value="rename" />
        <input type="hidden" name="id" value={category.id} />
        <label>
          <span className="sr-only">Rename {category.name}</span>
          <input
            name="name"
            defaultValue={category.name}
            required
            maxLength={120}
            aria-invalid={Boolean(actionError?.fieldErrors?.name) || undefined}
            aria-describedby={actionError ? errorId : undefined}
          />
        </label>
        <button className="button-secondary" type="submit" disabled={busy}>
          <Save aria-hidden="true" />{busy && submittedIntent === "rename" ? "Saving…" : "Save"}
        </button>
      </fetcher.Form>
      <fetcher.Form method="post">
        <input type="hidden" name="intent" value="delete" />
        <input type="hidden" name="id" value={category.id} />
        <button className="button-danger" type="submit" disabled={busy} aria-label={`Delete ${category.name}`}>
          <Trash2 aria-hidden="true" />{busy && submittedIntent === "delete" ? "Deleting…" : "Delete"}
        </button>
      </fetcher.Form>
      {actionError ? <p id={errorId} className="field-error row-error" role="alert">{actionError.fieldErrors?.name?.[0] ?? actionError.message}</p> : null}
    </div>
  );
}
