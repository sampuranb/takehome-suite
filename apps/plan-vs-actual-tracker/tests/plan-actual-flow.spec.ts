import { expect, test, type Page } from "@playwright/test";

const baseURL = process.env.PLAN_ACTUAL_BASE_URL ?? "http://localhost:5175";

async function signUp(page: Page, suffix: string) {
  const email = `plan.actual.${suffix}.${Date.now()}@example.com`;
  await page.goto(`${baseURL}/auth?mode=signup`);
  await page.getByLabel("Name").fill(`Reviewer ${suffix}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("takehome-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(`${baseURL}/`);
  return email;
}

async function addCategory(page: Page, name: string) {
  await page.goto(`${baseURL}/categories`);
  await page.getByLabel("Category name").fill(name);
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByRole("textbox", { name: `Rename ${name}` })).toHaveValue(name);
}

async function saveMonth(
  page: Page,
  month: string,
  values: { category: string; target: string; actual?: string },
) {
  await page.goto(`${baseURL}/planning?month=${month}`);
  const group = page.locator(".planning-category").filter({ hasText: values.category });
  await group.getByLabel(`Target for ${values.category}`).fill(values.target);
  await group.getByRole("button", { name: "Save target" }).click();
  await expect(group.getByLabel(`Target for ${values.category}`)).toHaveValue(Number(values.target).toFixed(2));
  if (values.actual) {
    await group.locator('.actual-create-form input[name="amount"]').fill(values.actual);
    await group.getByRole("button", { name: "Add actual" }).click();
    await expect(group.locator(".mini-metric strong")).toHaveText(
      `$${Number(values.actual).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
    );
  }
}

test("sample report, locking, direct enforcement, and tenant isolation", async ({ browser }) => {
  const first = await browser.newContext();
  const page = await first.newPage();
  await signUp(page, "owner");
  await addCategory(page, "Marketing");
  await addCategory(page, "Payroll");

  await saveMonth(page, "2026-01", { category: "Marketing", target: "5000", actual: "4800" });
  await saveMonth(page, "2026-01", { category: "Payroll", target: "20000", actual: "20500" });
  await saveMonth(page, "2026-02", { category: "Marketing", target: "5000" });
  await saveMonth(page, "2026-02", { category: "Payroll", target: "20000", actual: "19800" });

  await page.goto(`${baseURL}/report?start=2026-01&end=2026-02`);
  const summary = page.getByLabel("Range summary");
  await expect(summary.getByText("$50,000.00")).toBeVisible();
  await expect(summary.getByText("$45,100.00")).toBeVisible();
  await expect(summary.getByText("-$4,900.00")).toBeVisible();
  await expect(summary.getByText("−9.80%")).toBeVisible();
  await expect(page.getByRole("row", { name: /Jan 2026 Marketing/ })).toContainText("−4.00%");
  await expect(page.getByRole("row", { name: /Feb 2026 Marketing/ })).toContainText("−100.00%");

  await page.goto(`${baseURL}/planning?month=2026-01`);
  await page.getByLabel("I understand this cannot be undone.").check();
  await page.getByRole("button", { name: "Lock 2026-01" }).click();
  await expect(page.getByText("2026-01 is locked")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save target" })).toHaveCount(0);

  const categoryResponse = await first.request.get(`${baseURL}/api/categories`);
  const categoryBody = await categoryResponse.json();
  const marketing = categoryBody.data.categories.find((category: { name: string }) => category.name === "Marketing");
  const lockedWrite = await first.request.put(`${baseURL}/api/plans/${marketing.id}`, {
    data: { month: "2026-01", target: "6000.00" },
  });
  expect(lockedWrite.status()).toBe(409);
  expect((await lockedWrite.json()).error.code).toBe("MONTH_LOCKED");

  const second = await browser.newContext();
  const secondPage = await second.newPage();
  await signUp(secondPage, "other");
  await secondPage.goto(`${baseURL}/categories`);
  await expect(secondPage.getByText("No reporting lines yet")).toBeVisible();
  await secondPage.goto(`${baseURL}/report?start=2026-01&end=2026-02`);
  await expect(secondPage.getByText("No categories to report")).toBeVisible();
  await expect(secondPage.getByText("Marketing")).toHaveCount(0);

  const crossTenantWrite = await second.request.put(`${baseURL}/api/plans/${marketing.id}`, {
    data: { month: "2026-02", target: "1.00" },
  });
  expect(crossTenantWrite.status()).toBe(404);
  expect((await crossTenantWrite.json()).error.code).toBe("NOT_FOUND");

  await first.close();
  await second.close();
});
