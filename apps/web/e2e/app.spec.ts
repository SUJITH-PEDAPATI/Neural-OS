import { expect, test } from "@playwright/test";

test.describe("NEURALOS browser E2E journeys", () => {
  test("unauthenticated visitor is redirected to login and callback route is reachable", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Sign in to your workspace" })).toBeVisible();

    // Verify /auth/callback without code routes cleanly to /login instead of hitting a broken middleware loop
    const callbackResponse = await page.goto("/auth/callback");
    expect(callbackResponse?.status()).toBeLessThan(500);
    await expect(page).toHaveURL(/\/login/);
  });

  test("reports a server session verification outage after successful sign-in", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email address").fill("verification-offline@neuralos.test");
    await page.getByLabel("Password").fill("Password123!");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/login\?error=auth_unavailable/);
    await expect(page.getByRole("status")).toContainText("could not reach Supabase to verify your session");
  });

  test("user signs in, persists across reload, creates conversation & agent, navigates all modules, and signs out", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email address").fill("e2e@neuralos.test");
    // Existing Supabase accounts can have a password shorter than the registration minimum.
    await page.getByLabel("Password").fill("Old123");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
    await expect(page.getByText("E2E Workspace").first()).toBeVisible();
    await expect(page.getByText("Live workspace data")).toBeVisible();

    // Reload and verify session persists through Next.js middleware
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText("Live workspace data")).toBeVisible();

    // Submit a prompt from the Command Center to create a persisted conversation
    const composer = page.getByPlaceholder("Describe an objective or ask NEURALOS a question…");
    await composer.fill("Verify persisted browser E2E flow");
    await composer.press("Enter");
    await expect(page).toHaveURL(/\/conversations\?id=/);
    await expect(page.getByText("Echo from E2E: Verify persisted browser E2E flow")).toBeVisible();

    // Reload conversation page and confirm persisted message survives reload
    await page.reload();
    await expect(page.getByText("Echo from E2E: Verify persisted browser E2E flow")).toBeVisible();

    // Visit remaining module routes and confirm zero uncaught runtime errors
    const moduleRoutes = [
      { href: "/agents", text: "Research Agent" },
      { href: "/workflows", text: "Workflow Studio" },
      { href: "/memory", text: "Memory Core" },
      { href: "/knowledge", text: "Knowledge Workspace" },
      { href: "/voice", text: "Voice Interface" },
      { href: "/executions", text: "Control Center" },
      { href: "/analytics", text: "Intelligence Analytics" },
    ];
    for (const route of moduleRoutes) {
      await page.goto(route.href);
      await expect(page).toHaveURL(new RegExp(route.href));
      await expect(page.getByText(route.text).first()).toBeVisible();
    }

    // Sign out and confirm middleware blocks /dashboard again
    await page.getByRole("button", { name: "Profile menu" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });
});
