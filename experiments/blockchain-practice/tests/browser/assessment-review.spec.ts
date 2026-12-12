import { expect, test } from "@playwright/test";

test("submitted choices, chain example and accessible statistics on wide and narrow screens", async ({ browser, page, baseURL }, testInfo) => {
  const api = "/assessment/api";
  const login = await page.request.post(api + "/admin/login", { data: { password: "assessment-browser-test-only" } });
  expect(login.ok()).toBe(true);
  const created = await page.request.post(api + "/admin/rounds", { data: { title: "제출 후 해설" } });
  const { round } = await created.json();
  await page.goto("/assessment/admin");
  const basic = page.locator("#mode-stats section").first();
  await expect(basic).toContainText("막힌 화면 응답 없음");
  await expect(basic.locator("meter")).toHaveCount(0);
  const student = await browser.newContext({ baseURL });
  try {
    const joined = await student.request.post(api + "/join", {
      data: { code: round.code, nickname: "복습 참여자", experience: "none" },
    });
    let { session } = await joined.json();
    const review = await student.newPage();
    const url = "/assessment/join/" + round.code;
    const comparison = review.getByRole("region", { name: "실습과 실제 비트코인 비교" });
    for (const data of [
      { choices: ["2", "3", "2", "3", "1", "2"] },
      { outcome: "incomplete" }, { outcome: "incomplete" }, { outcome: "incomplete" },
      { choices: ["1", "1", "3", "", "3", "1"],
        usability: {
          basic: { ratings: [4, 0, 5], stuck: "변조를 하고 변조 화면에서 동기화 복구를 못 했어요" },
          nonce: { ratings: [1, 2, 3], stuck: "메시지 복사" },
        } },
    ]) {
      expect(session.review).toBeUndefined();
      if (session.phase === "pre" || session.phase === "post") {
        await review.goto(url);
        await expect(review.getByRole("heading", { name: session.phase === "pre" ? "사전 평가" : "사후 평가", level: 1 })).toBeVisible();
        await expect(comparison).toHaveCount(0);
        await expect(review.locator(".review-section")).toHaveCount(0);
      }
      const result = await student.request.post(api + "/advance", {
        data: { code: round.code, revision: session.revision, phase: session.phase, data },
      });
      expect(result.ok()).toBe(true);
      session = (await result.json()).session;
    }
    await review.goto(url);
    await page.reload();
    await expect(basic).toContainText("사전 6.00 / 사후 2.00 / 변화 -4.00");
    const scores = basic.getByRole("meter", { name: "기초 실습 입문형 사후 평균" });
    await expect(scores).toHaveJSProperty("value", 2);
    await expect(scores).toHaveJSProperty("max", 8);
    await expect(page.getByRole("meter", { name: "넌스 찾기 입문형 사후 평균" })).toHaveJSProperty("max", 4);
    await expect(basic.getByRole("meter", { name: "기초 실습 입문형 다음 버튼 찾기 평균" })).toHaveJSProperty("value", 4);
    await expect(basic.getByRole("meter", { name: "기초 실습 입문형 실습 안내 평균" })).toHaveCount(0);
    await expect(basic).toContainText("실습 안내 보지 않음");
    await expect(basic.getByRole("meter", { name: "기초 실습 변조·검증 언급 인원" })).toHaveJSProperty("value", 1);
    await expect(basic.getByRole("meter", { name: "기초 실습 동기화·복구 언급 인원" })).toHaveJSProperty("value", 1);
    await expect(basic).not.toContainText("변조를 하고");
    for (const width of [1366, 390, 320]) {
      for (const view of [review, page]) await view.setViewportSize({ width, height: 850 });
      await review.getByRole("button", { name: "사후 평가", exact: true }).click();
      await expect(review.locator(".review-summary")).toHaveText("사후 선택형 6문항 중 3문항 정답");
      await expect(review.locator(".review-list details[open]")).toContainText("난이도 3");
      await expect(review.locator(".review-status")).toHaveText(["정답", "오답", "잘 모르겠음", "미응답", "정답", "정답"]);
      await review.getByRole("button", { name: "변조", exact: true }).click();
      await expect(review.locator(".review-chain")).toContainText("연결 실패");
      await expect(review.locator(".review-chain code")).toHaveText(["00d9…", "00a2…"]);
      const picker = comparison.getByRole("group", { name: "비교할 주제" });
      const transfer = picker.getByRole("button", { name: "송금" });
      const sync = picker.getByRole("button", { name: "동기화" });
      const nonce = picker.getByRole("button", { name: "넌스 찾기" });
      await transfer.focus();
      await transfer.press("Enter");
      await expect(transfer).toHaveAttribute("aria-pressed", "true");
      await expect(comparison.getByRole("list", { name: "기초 실습" })).toContainText("50코인에서 30코인");
      await expect(comparison.getByRole("list", { name: "실제 비트코인" })).toContainText("UTXO");
      await expect(comparison.getByRole("status")).toContainText("거래 출력을 합해");
      await sync.click();
      await expect(transfer).toHaveAttribute("aria-pressed", "false");
      await expect(comparison).toContainText("한 서버에서");
      await expect(comparison).toContainText("누적 작업량");
      await nonce.click();
      await expect(nonce).toHaveAttribute("aria-pressed", "true");
      await expect(comparison.getByRole("list", { name: "넌스 찾기 실습" })).toContainText("한 번");
      await expect(comparison.getByRole("list", { name: "실제 비트코인" })).toContainText("목표값 이하");
      await expect(comparison.getByRole("status")).toContainText("비트코인이 지급되지 않아요");
      await expect(review.locator(".review-chain")).toContainText("연결 실패");
      for (const view of [review, page]) {
        expect(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.REVIEW_SCREENSHOTS) {
          await view.evaluate(() => scrollTo(0, 0));
          const path = testInfo.outputPath((view === page ? "admin" : "review") + width + ".png");
          await view.screenshot({ path, fullPage: true });
        }
      }
      await review.getByRole("button", { name: "동기화 복구" }).click();
      await expect(review.locator(".review-chain code")).toHaveText(["00a2…", "00a2…"]);
      await review.getByRole("button", { name: "사전 평가", exact: true }).click();
      await expect(review.locator(".review-summary")).toHaveText("사전 선택형 6문항 중 6문항 정답");
      await expect(review.getByRole("link", { name: /자유 실습 열기/ })).toHaveAttribute("href", "/");
    }
    const saved = await (await student.request.get(api + "/session?code=" + round.code)).json();
    expect(saved.session).toEqual(session);
    // The existing free-response format has no choice answer key or review.
    await review.route("**/assessment/api/session?*", (route) => route.fulfill({
      json: { ...saved, session: { ...saved.session, question_version: "original", review: undefined } },
    }));
    await review.reload();
    await expect(comparison).toBeVisible();
    await expect(review.locator(".review-list")).toHaveCount(0);
    await expect(comparison.getByRole("button", { name: "송금" })).toBeVisible();
  } finally {
    await student.close();
  }

  // A pending written reason excludes the pair from basic scores only.
  // A zero score is a valid sample and an unseen guide is not a rating.
  const second = await page.request.post(api + "/join", {
    data: { code: round.code, nickname: "심화 참여자", experience: "some" },
  });
  let { session } = await second.json();
  for (const data of [
    { answers: ["", "", "검토 전"] },
    { outcome: "incomplete" }, { outcome: "incomplete" }, { outcome: "incomplete" },
    { usability: { basic: { ratings: [2, 3, 1], stuck: "변조 화면" } } },
  ]) {
    const result = await page.request.post(api + "/advance", {
      data: { code: round.code, revision: session.revision, phase: session.phase, data },
    });
    expect(result.ok()).toBe(true);
    session = (await result.json()).session;
  }
  await page.reload();
  await expect(basic).toContainText("심화형 · 채점된 대응 표본 0명");
  await expect(basic.getByRole("meter", { name: "기초 실습 심화형 사후 평균" })).toHaveCount(0);
  await expect(page.getByRole("meter", { name: "넌스 찾기 심화형 사후 평균" })).toHaveJSProperty("value", 0);
  await expect(basic.getByRole("meter", { name: "기초 실습 입문형·심화형 전체 다음 버튼 찾기 평균" })).toHaveJSProperty("value", 3);
  await expect(basic.getByRole("meter", { name: "기초 실습 입문형·심화형 전체 실습 안내 평균" })).toHaveJSProperty("value", 3);
  await expect(basic.getByRole("meter", { name: "기초 실습 변조·검증 언급 인원" })).toHaveJSProperty("value", 2);
  await expect(basic.getByRole("meter", { name: "기초 실습 동기화·복구 언급 인원" })).toHaveJSProperty("max", 2);
});
