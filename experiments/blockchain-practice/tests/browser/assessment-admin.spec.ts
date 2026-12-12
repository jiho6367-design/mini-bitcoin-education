import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("two admin tabs keep the first grade and sync round actions without collapsing details", async ({ page, context }) => {
  const api = "/assessment/api";
  const loggedIn = await page.request.post(api + "/admin/login", { data: { password: "assessment-browser-test-only" } });
  expect(loggedIn.ok()).toBe(true);
  const created = await page.request.post(api + "/admin/rounds", { data: { title: "채점 충돌 확인" } });
  const { round } = await created.json();
  const joined = await page.request.post(api + "/join", {
    data: { code: round.code, nickname: "운영 검증", experience: "none" },
  });
  let { session } = await joined.json();
  for (const data of [
    { answers: ["", "", "이전 블록 해시 비교", "거래 검증"] },
    { outcome: "independent" }, { outcome: "incomplete" }, { outcome: "incomplete" }, {},
  ]) {
    const advanced = await page.request.post(api + "/advance", {
      data: { code: round.code, revision: session.revision, phase: session.phase, data },
    });
    expect(advanced.ok()).toBe(true);
    session = (await advanced.json()).session;
  }
  const second = await context.newPage();
  await second.clock.install();
  for (const tab of [page, second]) {
    await tab.goto("/assessment/admin");
    await tab.getByRole("button", { name: /^운영 검증/ }).click();
  }
  await second.bringToFront();
  const refresh = async () => {
    const poll = second.waitForResponse((response) => response.url().endsWith("/rounds/" + round.id + "/responses"));
    await second.clock.fastForward(5100);
    await poll;
  };
  await second.getByText("실습 결과와 편의성 응답").click();
  const detail = second.locator("#details > details");
  await expect(detail).toContainText("자기보고 독립 완료");
  await expect(detail).toContainText("시스템 수행 기록 · 미확인");
  const otherGrade = second.locator('select[name="pre-3"]');
  await otherGrade.focus();
  await refresh();
  await expect(otherGrade).toBeFocused();
  await expect(detail).toHaveJSProperty("open", true);

  const download = second.waitForEvent("download");
  await second.getByRole("button", { name: "익명 CSV 저장" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).not.toContain(session.id);
  expect(csv).not.toContain("이전 블록 해시 비교");
  expect(csv.split("\r\n")[1]).toMatch(/^"intro","","0"/); // pre ungraded, post scored zero

  await otherGrade.selectOption("1");
  await page.locator('select[name="pre-2"]').selectOption("1");
  await page.getByRole("button", { name: "채점 저장" }).click();
  await expect(page.locator("#status")).toHaveText("채점을 저장했습니다.");
  await second.getByRole("button", { name: "채점 저장" }).click();
  await expect(second.locator("#details [role=alert]")).toContainText("다른 화면에서 먼저 채점");
  await expect(otherGrade).toHaveValue("1");
  await second.getByRole("button", { name: "변경 되돌리기" }).click();
  await expect(second.locator('select[name="pre-2"]')).toHaveValue("1");
  await expect(otherGrade).toHaveValue("");
  await expect(detail).toHaveJSProperty("open", true);

  await page.getByRole("button", { name: "회차 마감" }).click();
  await expect(page.locator("#round-toggle")).toHaveText("회차 다시 열기");
  await second.bringToFront();
  await refresh();
  await expect(second.locator("#round-toggle")).toHaveText("회차 다시 열기");
  await expect(second.locator("#round option:checked")).toContainText("마감");
  await expect(detail).toHaveJSProperty("open", true);
  await second.getByRole("button", { name: "회차 다시 열기" }).click();
  await expect(second.locator("#round-toggle")).toHaveText("회차 마감");
});
