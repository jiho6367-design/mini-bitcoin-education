import { expect, test } from "@playwright/test";

test("first-time learner can read optional help without changing answers or completing a task", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const title = (name: string) => page.getByRole("heading", { level: 1, name, exact: true });
  const tips = page.locator("#assessment-stage .assessment-task-help");
  const next = button("다음 단계");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/assessment/admin");
  await page.getByLabel("운영자 비밀번호").fill("assessment-browser-test-only");
  await button("로그인").click();
  await button("테스트 설문 새로 시작").click();
  await expect(page).toHaveURL(/\/join\/test-/);
  const code = page.url().split("/").at(-1);
  const readSession = async () => (await (await page.request.get("/assessment/api/session?code=" + code)).json()).session;
  await page.getByLabel("별명", { exact: true }).fill("처음 실습");
  await page.getByLabel("블록체인 실습 경험").selectOption("none");
  await button("동의하고 참여").click();
  await expect(title("사전 평가")).toBeVisible();
  await expect(tips).toHaveCount(0);
  await next.click();
  await button("실습으로 넘어가기").click();

  for (const example of [
    { name: "거래·채굴", width: 320, prompt: /50코인.*20코인/, first: /연속 실행.*거래·서명.*송금액.*20/, second: /30코인.*70코인/ },
    { name: "변조·복구", width: 390, prompt: /빨간 ×/, first: /변조를 찾아낸.*실패 이유.*다른 노드와 동기화/, second: /체인 유효.*해시.*JSON/ },
    { name: "넌스 찾기", width: 1366, prompt: /복사하지 않고/, first: /사용할 메시지.*메시지 복사.*붙여넣/, second: /한꺼번에.*난이도별로 따로.*실행 기록/ },
  ]) {
    await page.setViewportSize({ width: example.width, height: 844 });
    await expect(title(example.name)).toBeVisible();
    await expect(tips).toHaveCount(2);
    await expect(page.locator(".assessment-box ol + .assessment-task-help")).toHaveCount(1);
    await expect(tips.locator("p:visible")).toHaveCount(0);
    const initial = await readSession();
    const first = tips.first().locator("summary");
    await expect(first).toContainText(example.prompt);
    await first.press("Enter");
    await expect(tips.first().locator("p")).toBeVisible();
    await expect(tips.first().locator("p")).toContainText(example.first);
    await tips.last().locator("summary").click();
    await expect(tips.last().locator("p")).toBeVisible();
    await expect(tips.last().locator("p")).toContainText(example.second);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await first.click();
    await expect(tips.first().locator("p")).toBeHidden();
    if (example.name === "변조·복구") {
      await expect(button("변조 실습 열기")).toBeDisabled();
      await expect(button("거래·채굴 다시 열기")).toBeEnabled();
    }
    if (example.name === "넌스 찾기") {
      await expect(button("메시지 복사")).toBeEnabled();
      await expect(page.getByLabel("찾은 넌스").first()).toHaveValue("");
      await expect(page.getByLabel("찾은 넌스").last()).toHaveValue("");
    }
    await expect(next).toBeDisabled();
    expect(await readSession()).toEqual(initial);
    await page.getByRole("radio", { name: "미완료", exact: true }).check();
    await next.click();
  }
  await expect(title("사후 평가")).toBeVisible();
  await expect(tips).toHaveCount(0);
  await page.goto("/");
  await expect(page.locator(".assessment-task-help")).toHaveCount(0);
});
