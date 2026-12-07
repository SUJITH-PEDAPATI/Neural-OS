import { expect, test } from "@playwright/test";

test("creates a template and connects steps on a blank canvas", async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto("/login");
  await page.getByLabel("Email address").fill("e2e@neuralos.test");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });

  await page.getByRole("link", { name: "Workflow Studio", exact: true }).click();
  await page.getByRole("button", { name: "Create workflow" }).click();
  let picker = page.getByRole("dialog", { name: "Create workflow" });
  await picker.getByLabel("Search templates").fill("summarizer");
  await picker.getByText("Brief summarizer", { exact: true }).click();
  await expect(picker.getByLabel("Writing agent")).toHaveValue("33333333-3333-4333-8333-333333333333");
  await picker.getByLabel("Workflow name").fill("Weekly brief");
  await picker.getByRole("button", { name: "Open editor" }).click();
  await expect(page.getByLabel("Workflow name")).toHaveValue("Weekly brief", { timeout: 20_000 });
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  await page.getByRole("link", { name: "Back to Workflow Studio" }).click();
  await page.getByRole("button", { name: "Create workflow" }).click();
  picker = page.getByRole("dialog", { name: "Create workflow" });
  await picker.getByLabel("Workflow name").fill("Create from scratch");
  await picker.getByRole("button", { name: "Open editor" }).click();
  await expect(page.getByLabel("Workflow name")).toHaveValue("Create from scratch");
  const library = page.getByRole("complementary", { name: "Node library" });
  await page.getByRole("button", { name: "Add first step" }).click();
  await expect(library.getByLabel("Search workflow nodes")).toBeFocused();
  await library.getByRole("button", { name: /Manual start/ }).click();
  await page.getByRole("button", { name: "Add next step after Manual start", exact: true }).click();
  await library.getByLabel("Search workflow nodes").fill("empty input");
  await library.getByRole("button", { name: /Check for empty input/ }).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await page.getByRole("button", { name: "Add true branch after Check for empty input", exact: true }).click();
  await library.getByRole("button", { name: /Return result/ }).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Workflow saved.");
  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
});
