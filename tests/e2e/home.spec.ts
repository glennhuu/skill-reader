import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test("renders the home page and Tailwind styles with JavaScript disabled", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Skill Reader - Understand Any Agent Skill: Visual Flow, Inputs, Outputs & Risks");
  await expect(page.getByRole("heading", { level: 1, name: "Analyze an Agent Skill" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View Skill Reader on GitHub" }).locator("svg")).toBeVisible();
  await expect(page.locator('summary[aria-label="Switch language"] svg')).toBeVisible();
  await expect(page.getByRole("link", { name: "Browse a public skill repository" })).toHaveAttribute("href", "/github/anthropics/skills");
  await expect(page.locator('[data-slot="card"]')).toHaveCSS("display", "flex");
});

test("serves the Chinese home page at /zh-CN and 301-redirects the legacy /en", async ({ page, request }) => {
  const chinese = await page.goto("/zh-CN");
  expect(chinese?.status()).toBe(200);
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByRole("heading", { level: 1, name: "解读 Agent Skill" })).toBeVisible();

  const legacy = await request.get("/en", { maxRedirects: 0 });
  expect(legacy.status()).toBe(301);
  expect(new URL(legacy.headers().location, "http://127.0.0.1:3100").pathname).toBe("/");
});
