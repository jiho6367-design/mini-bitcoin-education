import { expect, test } from "@playwright/test";

test("administrator repeats an isolated run; mobile guide transfers observed basic and nonce results", async ({ page, browser, baseURL }) => {
  await page.goto("/assessment/admin");
  await page.getByLabel("운영자 비밀번호").fill("assessment-browser-test-only");
  await page.getByRole("button", {name:"로그인", exact:true}).click();
  await page.getByRole("button", {name:"테스트 설문 새로 시작"}).click();
  await expect(page).toHaveURL(/\/join\/test-/);
  const first=page.url();
  const anon=await browser.newContext({baseURL});
  expect((await anon.request.get(first)).status()).toBe(401);
  await anon.close();
  await page.goto("/assessment/admin");
  await page.getByRole("button", {name:"테스트 설문 새로 시작"}).click();
  await expect(page).toHaveURL(/\/join\/test-/);
  expect(page.url()).not.toBe(first);
  const testRound = page.url().split("/").at(-1)!;
  const listed = await (await page.request.get("/assessment/api/admin/rounds")).json();
  expect(listed.rounds.some((round: {code:string}) => round.code === testRound)).toBe(false);
  await page.setViewportSize({width:390,height:844});
  await page.getByLabel("별명", {exact:true}).fill("격리 테스트");
  await page.getByLabel("블록체인 실습 경험").selectOption("none");
  await page.getByRole("button", {name:"동의하고 참여"}).click();
  await page.getByRole("button", {name:"다음 단계",exact:true}).click();
  const [lab]=await Promise.all([page.context().waitForEvent("page"),
    page.getByRole("button",{name:"평가용 기초 실습 열기 (새 탭)"}).click()]);
  await lab.setViewportSize({width:390,height:844});
  const guide=lab.getByRole("complementary",{name:"실습 가이드"});
  await expect(guide).toContainText("첫 지갑을 만드세요");
  const anchored = await guide.evaluate(el => getComputedStyle(el).bottom);
  expect(anchored).not.toBe("auto");
  for(const name of ["Alice","Bob"]){
    await lab.locator("#wallet-name").fill(name);
    await lab.locator("#wallet-create").click();
    await expect(lab.locator("#wallet-list").getByText(name,{exact:true})).toBeVisible();
  }
  const nav = (name:string) => lab.locator("#primary-nav [data-page="+name+"]").click();
  await nav("mining");
  await lab.locator("#mining-fast").click();
  await expect(lab.locator("#mining-status")).toContainText("성공");
  await nav("transaction");
  await lab.locator("#tx-from").selectOption({label:"Alice"});
  await lab.locator("#tx-to").selectOption({label:"Bob"});
  await lab.locator("#tx-prepare").click();
  await expect(guide).toContainText("서명");
  await lab.locator("#tx-sign").click();
  await lab.locator("#tx-submit").click();
  await expect(page.locator("#auto-pending")).toHaveValue(/Alice: 50코인.*Bob: 50코인/);
  await nav("mempool");
  await nav("mining");
  await lab.locator("#mining-fast").click();
  await expect(page.locator("#auto-confirmed")).toHaveValue(/Alice: 30코인.*Bob: 70코인/);
  await expect(guide).toContainText("확정 잔액");
  await lab.close();
  await page.getByRole("radio", {name:"독립 완료",exact:true}).check();
  await page.getByRole("button",{name:"다음 단계",exact:true}).click();
  const [tamper]=await Promise.all([page.context().waitForEvent("page"),
    page.getByRole("button",{name:"앞 단계의 기초 실습 열기 (새 탭)"}).click()]);
  await tamper.locator("#node-select").selectOption("B");
  await tamper.locator("#tamper-block").selectOption("2");
  await tamper.locator("#tamper-tx").selectOption("1");
  await tamper.locator("#tamper-value").fill("21");
  await tamper.locator("#tamper-start").click();
  await tamper.locator("#confirm-accept").click();
  await expect(page.locator("#auto-failure")).toHaveValue(/^실패 검사:/);
  await tamper.locator("#chain-sync").click();
  await expect(page.locator("#auto-recovery")).toHaveValue(/끝 블록 해시가 일치/);
  await tamper.close();
  await page.getByRole("radio", {name:"독립 완료",exact:true}).check();
  await page.getByRole("button",{name:"다음 단계",exact:true}).click();
  const [nonce]=await Promise.all([page.context().waitForEvent("page"),
    page.getByRole("link",{name:"넌스 찾기 열기 (새 탭)"}).click()]);
  const nonceGuide=nonce.getByRole("complementary",{name:"실습 가이드"});
  await expect(nonceGuide).toContainText("메시지를 복사");
  await nonce.locator("#nonce-message").fill("mini-bitcoin-nonce-study-01");
  await nonce.locator("#nonce-mode").selectOption("cpu");
  for (const d of [2,3]) {
    await nonce.locator("#nonce-difficulty").fill(String(d));
    await nonce.locator("#nonce-run").click();
    await expect(page.locator("#d"+d+"-nonce")).toHaveValue(/^[0-9]+$/);
  }
  await expect(nonceGuide).toContainText("설문으로 돌아가");
  const returned = nonce.waitForEvent("close");
  await nonceGuide.getByRole("link",{name:"설문으로 돌아가기"}).click();
  await returned;
  await expect(page.getByRole("heading",{name:"넌스 찾기",exact:true})).toBeVisible();
  await page.getByRole("radio", {name:"독립 완료",exact:true}).check();
  await page.getByRole("button",{name:"다음 단계",exact:true}).click();
  await expect(page.getByRole("heading",{name:"사후 평가",exact:true})).toBeVisible();
  // A normal destination has no survey return even in a browser already registered.
  await page.getByRole("button",{name:"제출 확인"}).click();
  await page.getByRole("button",{name:"최종 제출"}).click();
  await expect(page.getByRole("heading",{name:"제출 완료",exact:true})).toBeVisible();
  await page.getByRole("link",{name:"실습실 첫 화면으로 가기"}).click();
  await expect(page.getByRole("complementary",{name:"실습 가이드"})).toBeVisible();
  await expect(page.getByText("설문으로 돌아가기",{exact:true})).not.toBeVisible();
});
