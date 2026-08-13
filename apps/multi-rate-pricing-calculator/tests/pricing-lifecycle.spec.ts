import { expect, test, type Page } from "@playwright/test";

const baseURL = process.env.PRICING_BASE_URL ?? "http://127.0.0.1:8000";
const password = "Takehome-password-42";

async function signUp(page: Page, email: string, name: string) {
  await page.goto(`${baseURL}/auth?mode=sign-up`);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Your pricing documents" })).toBeVisible();
}

async function addLine(
  page: Page,
  values: {
    description: string;
    quantity: string;
    unitPrice: string;
    discountKind: "No discount" | "Fixed amount" | "Percentage";
    fixedDiscount?: string;
    discountPercent?: string;
    taxPercent: string;
  },
) {
  await page.getByLabel("Description").fill(values.description);
  await page.getByLabel("Quantity").fill(values.quantity);
  await page.getByLabel("Unit price").fill(values.unitPrice);
  await page.getByLabel("Discount kind").selectOption({ label: values.discountKind });
  if (values.discountKind === "Fixed amount") {
    await page.getByLabel("Fixed discount").fill(values.fixedDiscount ?? "");
  }
  if (values.discountKind === "Percentage") {
    await page.getByLabel("Discount percentage").fill(values.discountPercent ?? "");
  }
  await page.getByLabel("Tax percentage").fill(values.taxPercent);
  await page.getByRole("button", { name: "Add line" }).click();
  await expect(page.getByRole("row", { name: new RegExp(values.description) })).toBeVisible();
}

test("complete pricing lifecycle and tenant isolation", async ({ browser }) => {
  const nonce = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const firstEmail = `pricing-first-${nonce}@example.com`;
  const secondEmail = `pricing-second-${nonce}@example.com`;
  const title = `Lifecycle ${nonce}`;
  const issueDate = new Date().toISOString().slice(0, 10);

  const firstContext = await browser.newContext();
  const first = await firstContext.newPage();
  await first.setViewportSize({ width: 375, height: 812 });
  await signUp(first, firstEmail, "First Reviewer");

  await first.getByRole("link", { name: "Create document" }).click();
  await first.getByLabel("Title").fill(title);
  await first.getByLabel("Customer name").fill("Example Customer");
  await first.getByLabel("Issue date").fill(issueDate);
  await first.getByRole("button", { name: "Create draft" }).click();

  await addLine(first, {
    description: "Implementation",
    quantity: "2",
    unitPrice: "100.00",
    discountKind: "Fixed amount",
    fixedDiscount: "20.00",
    taxPercent: "5",
  });
  await addLine(first, {
    description: "Add-on",
    quantity: "1",
    unitPrice: "50.00",
    discountKind: "No discount",
    taxPercent: "5",
  });
  await addLine(first, {
    description: "Service",
    quantity: "1",
    unitPrice: "200.00",
    discountKind: "Percentage",
    discountPercent: "10",
    taxPercent: "0",
  });

  const totals = first.getByLabel("Document totals");
  await expect(totals).toContainText("450.00");
  await expect(totals).toContainText("40.00");
  await expect(totals).toContainText("11.50");
  await expect(totals).toContainText("421.50");

  const documentURL = first.url().split("?")[0];
  const documentId = documentURL.split("/").pop();
  await first.getByRole("button", { name: "Finalize document" }).click();
  await expect(first.getByText("Snapshots are locked.")).toBeVisible();
  await expect(first.getByRole("button", { name: "Save details" })).toHaveCount(0);

  const csrfCookie = (await firstContext.cookies()).find((cookie) => cookie.name === "csrftoken");
  expect(csrfCookie).toBeTruthy();
  const mutation = await first.request.put(`${baseURL}/api/documents/${documentId}`, {
    headers: { "X-CSRFToken": csrfCookie!.value },
    data: { title: "Forbidden", customer_name: "Example Customer", issue_date: issueDate },
  });
  expect(mutation.status()).toBe(409);

  await first.getByRole("button", { name: "Duplicate as draft" }).click();
  await expect(first.getByRole("heading", { name: `Copy of ${title}` })).toBeVisible();
  await expect(first.getByRole("button", { name: "Save details" })).toBeVisible();
  await expect(first.getByLabel("Document totals")).toContainText("421.50");
  const duplicateURL = first.url().split("?")[0];
  expect(duplicateURL).not.toBe(documentURL);

  await first.getByRole("link", { name: "Reports" }).click();
  await first.getByLabel("Start date").fill(issueDate);
  await first.getByLabel("End date").fill(issueDate);
  await first.getByRole("button", { name: "Run report" }).click();
  await expect(first.getByLabel("Report totals")).toContainText("421.50");

  const secondContext = await browser.newContext();
  const second = await secondContext.newPage();
  await signUp(second, secondEmail, "Second Reviewer");
  await expect(second.getByText(title)).toHaveCount(0);
  await expect(second.getByText(`Copy of ${title}`)).toHaveCount(0);
  const foreignHTML = await second.request.get(documentURL);
  expect(foreignHTML.status()).toBe(404);
  const foreignDuplicateHTML = await second.request.get(duplicateURL);
  expect(foreignDuplicateHTML.status()).toBe(404);
  const foreignAPI = await second.request.get(`${baseURL}/api/documents/${documentId}`);
  expect(foreignAPI.status()).toBe(404);

  await firstContext.close();
  await secondContext.close();
});
