import { expect, test } from "@playwright/test";

test("모바일에서 오프라인 제출과 응답 유실 후에도 같은 답변이 한 번만 집계된다", async ({page, browser, baseURL}) => {
  let capacityRequests = 0;
  page.on("request", request => {
    if (request.url().endsWith("/assessment/api/admin/lab-capacity")) capacityRequests++;
  });
  await page.goto("/assessment/admin");
  await page.getByLabel("운영자 비밀번호").fill("assessment-browser-test-only");
  expect(capacityRequests).toEqual(0);
  await page.getByRole("button", {name: "로그인", exact: true}).click();
  await expect(page.locator("#assessment-capacity")).toContainText("개 남음");
  await page.getByLabel("새 회차 이름").fill("오프라인 제출 확인");
  await page.getByRole("button", {name: "회차 만들기"}).click();
  await expect(page.locator("#status")).toContainText("평가 회차를 열었습니다");
  const invitation = await page.getByLabel("팀원에게 보낼 링크").inputValue();
  const context = await browser.newContext({baseURL, viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  try {
    const phone = await context.newPage();
    const click = (name: string) => phone.getByRole("button", {name, exact: true}).click();
    const heading = (name: string) => phone.getByRole("heading", {name, level: 1, exact: true});
    const submit = async () => {
      await click("제출 확인");
      await click("최종 제출");
    };
    await phone.goto(invitation);
    await phone.getByLabel("별명", {exact: true}).fill("모바일 확인");
    await phone.getByLabel("블록체인 실습 경험").selectOption("none");
    await click("동의하고 참여");
    await click("다음 단계");
    await click("실습으로 넘어가기");
    for (const name of ["거래·채굴", "변조·복구", "넌스 찾기"]) {
      await expect(heading(name)).toBeVisible();
      await phone.getByRole("radio", {name: "미완료", exact: true}).check();
      await click("다음 단계");
    }
    await expect(heading("사후 평가")).toBeVisible();
    const reason = phone.getByLabel("이유 (선택)", {exact: true}).first();
    const answer = "오프라인에서 남긴 마지막 답변";
    const issue = phone.locator("#assessment-issue");
    await context.setOffline(true);
    await reason.fill(answer);
    await submit();
    await expect(issue).toContainText("연결");
    await expect(reason).toHaveValue(answer);
    await expect(page.locator("#totals .metric").nth(1).locator("strong")).toHaveText("0");
    const saved = phone.waitForResponse(response => response.url().endsWith("/assessment/api/draft") && response.ok());
    await context.setOffline(false);
    await saved;
    await phone.reload();
    await expect(reason).toHaveValue(answer);

    // The server commits the next POST, but its acknowledgement never reaches the phone.
    await phone.route("**/assessment/api/advance", async route => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort("connectionfailed");
    }, {times: 1});
    await submit();
    await expect(issue).toContainText("연결");
    await submit();
    await expect(heading("제출 완료")).toBeVisible();
    await phone.reload();
    await expect(heading("제출 완료")).toBeVisible();
    await expect(page.locator("#totals .metric").nth(1).locator("strong")).toHaveText("1");
    await page.getByRole("button", { name: /^모바일 확인/ }).click();
    await expect(page.getByText("이유 · " + answer)).toBeVisible();
  } finally {
    await context.close();
  }
});
