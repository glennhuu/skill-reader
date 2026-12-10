import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test("renders the home page and Tailwind styles with JavaScript disabled", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Skill Reader - 一键看懂 Agent Skill：可视化执行流程、输入输出与风险");
  await expect(page.getByRole("heading", { level: 1, name: "解读 Agent Skill" })).toBeVisible();
  await expect(page.getByRole("link", { name: "在 GitHub 上查看 Skill Reader" }).locator("svg")).toBeVisible();
  await expect(page.locator('summary[aria-label="切换语言"] svg')).toBeVisible();
  await expect(page.getByRole("link", { name: "查看示例" })).toHaveAttribute("href", "/github/anthropics/skills");
  await expect(page.locator('[data-slot="card"]')).toHaveCSS("display", "flex");
});
