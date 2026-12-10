import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:3102" });

test("streams a live analysis, renders its evidence and reuses a successful result across commits", async ({ page, request, baseURL }) => {
  const first = "abc1234" + "a".repeat(33);
  const second = "def5678" + "b".repeat(33);
  const prefix = "/github/ExampleOrg/SkillBox/tree/";
  const path = (sha: string) => prefix + sha + "/Skills/PDF%20Pack";
  await page.goto(path(first));
  const posted = page.waitForResponse((response) => response.url().endsWith("/api/analyses") && response.request().method() === "POST");
  await page.getByRole("button", { name: "开始解析" }).click();
  const response = await posted;
  const payload = response.request().postDataJSON();
  const job = await response.json();
  expect(job.status).toBe("running");
  expect(job.canonicalUrl).toBe(path(first));

  await expect(page.locator(".run-status")).toContainText("实时解析进度");
  await expect(page.locator(".pipeline li")).toHaveCount(8);
  const events = await request.get("/api/analyses/" + job.analysisId + "/events");
  expect(events.headers()["content-type"]).toContain("text/event-stream");
  const sse = await events.text();
  for (const marker of ["event: stage", "event: partial", '"stage":"llm"', "event: done"]) expect(sse).toContain(marker);
  await expect(page.getByText("由 AI 根据原文生成，点击任意内容可核对原文依据")).toBeVisible();
  await expect(page.getByText("基础结构视图（未启用 AI 解析）")).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
  await expect(page.getByRole("heading", { name: "执行流程（AI 总结）" })).toBeVisible();
  const flow = page.getByRole("region", { name: "执行流程" });
  const evidence = page.getByRole("complementary", { name: "原文依据" });
  await flow.getByRole("button", { name: /如果已扫描/ }).click();
  await expect(evidence.locator('[data-line="7"][data-highlighted="true"]')).toContainText("If a report is scanned");
  await expect(flow.getByRole("button", { name: /询问用户确认 未验证/ })).toBeVisible();
  await expect(flow.getByRole("button", { name: /填写表单 scripts\/fill.py/ })).toBeVisible();
  await flow.getByRole("button", { name: "展开表单指南", exact: true }).click();
  await flow.getByRole("button", { name: "准备字段" }).click();
  await expect(evidence.getByRole("combobox", { name: "源文件" })).toHaveValue("references/forms.md");

  expect((await request.get(path(second), { maxRedirects: 0 })).status()).toBe(307);
  const duplicate = await request.get(path(second), { maxRedirects: 0 });
  expect(duplicate.status()).toBe(301);
  const repeated = await request.post("/api/analyses", { data: { ...payload, retry: true },
    headers: { origin: baseURL!, "user-agent": "Mozilla/5.0" } });
  expect(await repeated.json()).toEqual({ ...job, status: "done" });
  expect(await (await request.get("http://127.0.0.1:3101/llm/stats")).json()).toEqual({ calls: 2 });
});
