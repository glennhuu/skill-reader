import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test("renders the home page and Tailwind styles with JavaScript disabled", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Skill Reader");
  await expect(page.getByRole("heading", { level: 1, name: "Skill Reader" })).toBeVisible();
  await expect(page.locator('[data-slot="card"]')).toHaveCSS("display", "flex");
});
