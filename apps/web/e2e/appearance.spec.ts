import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const modules = ["/dashboard", "/conversations", "/agents", "/workflows", "/memory", "/knowledge", "/voice", "/executions", "/analytics", "/settings"];

test("themes persist and remain usable across workspace routes", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const html = page.locator("html");
  const captures = process.env.E2E_CAPTURE === "1" ? path.resolve("../../docs/ui-screenshots") : null;
  if (captures) await mkdir(captures, { recursive: true });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/login");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.getByRole("link", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in to your workspace" })).toBeVisible();
  await page.getByLabel("Email address").fill("e2e@neuralos.test");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
  await expect(page.getByText("Live workspace data")).toBeVisible();

  const workspace = page.getByRole("button", { name: "Choose workspace" });
  await workspace.click();
  await expect(page.getByRole("button", { name: /E2E Workspace/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(workspace).toBeFocused();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("link", { name: "AgentOS", exact: true }).first()).toHaveAttribute("title", "AgentOS");
  await page.getByRole("button", { name: "Expand sidebar" }).click();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("textbox").fill("settings");
  await palette.getByRole("link", { name: /Settings/ }).click();
  await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
  const selector = page.getByRole("group", { name: "Appearance" });
  await selector.getByRole("radio", { name: "Dark" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(selector.getByRole("radio", { name: "Light" })).toBeChecked();

  await page.getByRole("button", { name: "Profile menu" }).click();
  await page.getByRole("group", { name: "Appearance" }).first().getByText("System", { exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Escape");

  for (const mode of ["Dark", "Light"] as const) {
    await page.getByRole("button", { name: "Theme options" }).click();
    await page.getByRole("group", { name: "Appearance" }).first().getByText(mode, { exact: true }).click();
    await page.keyboard.press("Escape");
    for (const route of modules) {
      await page.goto(route);
      await expect(html).toHaveAttribute("data-theme", mode.toLowerCase());
      await expect(page.locator("main")).toBeVisible();
      const navigation = page.getByRole("navigation", { name: "Main navigation" });
      await expect(navigation.locator('[aria-current="page"]')).toHaveAttribute("href", route);
      if (route === "/dashboard") await expect(page.getByText("Live workspace data")).toBeVisible();
      if (captures && ["/dashboard", "/agents", "/analytics", "/voice", "/settings"].includes(route)) {
        if (route === "/dashboard" || route === "/voice") await expect(page.locator('[data-neural-scene="webgl"]')).toBeVisible({ timeout: 20_000 });
        await page.screenshot({ path: path.join(captures, `${route.slice(1)}-${mode.toLowerCase()}.png`), animations: "disabled" });
      }
      if (route === "/dashboard" && mode === "Dark" && process.env.E2E_CAPTURE === "1") {
        const measurement = await page.evaluate(() => new Promise<{ frames: number; duration: number }>((resolve) => {
          const start = performance.now();
          let frames = 0;
          const sample = (now: number) => {
            frames++;
            if (now - start >= 2000) resolve({ frames, duration: now - start });
            else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }));
        console.log("Dashboard browser frame sample", measurement);
      }
    }
  }

  await page.goto("/workflows");
  await page.getByRole("button", { name: "Create workflow" }).click();
  await page.getByRole("button", { name: "Open editor" }).click();
  await expect(page.getByLabel("Workflow name")).toBeVisible();
  await expect(page.locator(".react-flow")).toBeVisible();
  await page.getByRole("button", { name: /Return result/ }).click();
  await expect(page.locator(".react-flow__node").last()).toBeVisible();
  if (captures) await page.screenshot({ path: path.join(captures, "workflow-editor-light.png"), animations: "disabled" });

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "New tracked task" }).click();
  await page.getByLabel("Task objective").fill("Verify task detail");
  await page.getByRole("button", { name: "Save task" }).click();
  await page.getByRole("link", { name: /Verify task detail/ }).click();
  await expect(page.getByRole("heading", { name: "Verify task detail" })).toBeVisible();
  await expect(html).toHaveAttribute("data-theme", "light");

  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1920, 1366, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 860 });
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "What are we working on?" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
  await page.getByRole("button", { name: "Theme options" }).click();
  await page.getByRole("group", { name: "Appearance" }).first().getByText("Dark", { exact: true }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.keyboard.press("Escape");
  for (const route of modules) {
    await page.goto(route);
    await expect(page.locator("main")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(360);
  }
  await page.goto("/dashboard");
  if (captures) {
    await expect(page.locator('[data-neural-scene="webgl"]')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: path.join(captures, "dashboard-mobile.png"), animations: "disabled" });
  }
  await page.addInitScript(() => Object.defineProperty(window, "WebGL2RenderingContext", { value: undefined }));
  await page.reload();
  await expect(page.locator('[data-neural-scene="fallback"]')).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
  expect(errors).toEqual([]);
});
