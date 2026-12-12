import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("a mobile participant resumes, completes both labs, and submits once for grading", async ({ browser, page, baseURL }, testInfo) => {
  await page.goto("/assessment/admin");
  await page.getByLabel("운영자 비밀번호").fill("assessment-browser-test-only");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.getByLabel("새 회차 이름").fill("브라우저 확인 " + testInfo.project.name);
  await page.getByRole("button", { name: "회차 만들기" }).click();
  await expect(page.locator("#status")).toHaveText("평가 회차를 열었습니다. 팀원 링크를 복사할 수 있습니다.");
  const invite = page.getByLabel("팀원에게 보낼 링크");
  await expect(invite).toHaveValue(/\/assessment\/join\//);
  const url = await invite.inputValue();
  const code = url.split("/").at(-1);
  const visitor = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const other = await browser.newContext({ baseURL });
  try {
    const phone = await visitor.newPage();
    const second = await other.newPage();
    const title = (name: string) => phone.getByRole("heading", { name, level: 1, exact: true });
    const next = phone.getByRole("button", { name: "다음 단계", exact: true });
    await phone.goto(url);
    await expect(phone.getByRole("option", { name: "해 본 적 없음(추천)", exact: true })).toHaveCount(1);
    await expect(phone.getByRole("option", { name: "해 본 적 있음(난이도 상)", exact: true })).toHaveCount(1);
    await phone.getByLabel("별명", { exact: true }).fill("테스트 별명");
    await phone.getByLabel("블록체인 실습 경험").selectOption("none");
    await phone.getByRole("button", { name: "동의하고 참여" }).click();
    await expect(title("사전 평가")).toBeVisible();
    await expect(phone.getByText("채굴 화면 사진 안내")).toHaveCount(0);
    const firstState = await (await visitor.request.get("/assessment/api/session?code=" + code)).json();
    await second.goto(url);
    await second.getByLabel("별명", { exact: true }).fill("다른 참가자");
    await second.getByLabel("블록체인 실습 경험").selectOption("some");
    await second.getByRole("button", { name: "동의하고 참여" }).click();
    await expect(second.getByRole("heading", { name: "사전 평가", level: 1 })).toBeVisible();
    const secondState = await (await other.request.get("/assessment/api/session?code=" + code)).json();
    expect(firstState.session.question_version).toBe("intro");
    expect(secondState.session.question_version).toBe("advanced");
    expect(firstState.session.pre_form).toBe("A");
    expect(secondState.session.pre_form).toBe("A");
    await expect(second.getByText(/Node A가 송금을 검증해 대기열에 넣었습니다/)).toBeVisible();
    await expect(second.getByLabel("이유 (선택)", { exact: true })).toHaveCount(2);
    expect((await other.request.get("/assessment/api/admin/rounds")).status()).toBe(401);

    const choice = (number: number, value: string) =>
      phone.locator(`input[name="assessment-question-q${number}"][value="${value}"]`);
    const answer = phone.getByLabel("이유 (선택)", { exact: true }).first();
    await expect(phone.getByLabel("이유 (선택)", { exact: true })).toHaveCount(2);
    await visitor.setOffline(true);
    await choice(1, "2").check();
    await choice(2, "3").check();
    await choice(3, "2").check();
    await choice(5, "4").check();
    await choice(6, "2").check();
    await answer.fill("연결이 끊긴 동안 적은 코드 비교");
    await expect.poll(() => phone.evaluate(() => Object.values(localStorage).some((data) => data.includes("코드 비교")))).toBe(true);
    await visitor.setOffline(false);
    await phone.reload();
    await expect(answer).toHaveValue("연결이 끊긴 동안 적은 코드 비교");
    await expect(choice(1, "2")).toBeChecked();
    const preConfirm = phone.getByRole("dialog", {name:"사전 평가를 마치고 넘어갈까요?"});
    await next.click();
    await expect(preConfirm).toBeVisible();
    await preConfirm.getByRole("button",{name:"계속 작성",exact:true}).click();
    await expect(title("사전 평가")).toBeVisible();
    await expect(answer).toHaveValue("연결이 끊긴 동안 적은 코드 비교");
    await next.click();
    await preConfirm.getByRole("button",{name:"실습으로 넘어가기",exact:true}).click();
    await expect(title("거래·채굴")).toBeVisible();
    await expect(phone.getByText(/‘채굴’ 탭에서.*시작 코인 50개를 확정하세요/)).toBeVisible();
    await expect(phone.getByText(/‘거래·서명’ 탭에서.*‘송금액’을 20으로 두고/)).toBeVisible();
    await expect(phone.getByText("채굴 화면 사진 안내", { exact: true })).toHaveCount(0);
    await expect(phone.locator("#assessment-stage img")).toHaveCount(0);
    const assessmentPageStartedAt = await phone.evaluate(() => performance.timeOrigin);
    const pending = phone.getByLabel("채굴 전 대기열과 두 지갑의 잔액");
    await pending.fill("실습 탭을 열기 전 저장한 대기열 관찰");
    const [basic] = await Promise.all([
      visitor.waitForEvent("page"),
      phone.getByRole("button", { name: "채굴 실습 열기", exact: true }).click(),
    ]);
    await expect(basic).toHaveURL(/\/assessment\/lab\/basic\?.*variant=original/);
    await expect(basic.getByRole("heading", { name: "지갑", level: 1, exact: true })).toBeVisible();
    expect((await other.request.get(basic.url())).status()).toBe(409);
    await expect(phone).toHaveURL(url);
    await expect(pending).toHaveValue("실습 탭을 열기 전 저장한 대기열 관찰");
    await expect(basic.getByRole("link",{name:"설문으로 돌아가기",exact:true})).toBeHidden();
    await basic.getByText("실습을 끝내기 어렵나요?",{exact:true}).click();
    const earlyReturn = basic.waitForEvent("close");
    await basic.getByRole("link",{name:"미완료로 설문 돌아가기"}).click();
    await earlyReturn;
    await expect(title("거래·채굴")).toBeVisible();
    await expect(pending).toHaveValue("실습 탭을 열기 전 저장한 대기열 관찰");
    await phone.getByRole("radio", { name: "미완료" }).check();
    await next.click();
    await expect(title("변조·복구")).toBeVisible();
    await expect(phone.locator("#assessment-stage img")).toHaveCount(0);
    await expect(phone.getByText(/화면 사진 안내/)).toHaveCount(0);
    const recovery = phone.getByLabel("동기화 뒤 Node A와 B의 비교 결과");
    await recovery.fill("보완 실습을 열기 전에 적은 메모");
    const tamperEntry = phone.getByRole("button", { name: "변조 실습 열기", exact: true });
    await expect(tamperEntry).toBeDisabled();
    await expect(phone.getByText(/변조할 송금이 아직 블록에 없습니다/)).toBeVisible();
    const blocked = await phone.request.post("/assessment/lab/open", {
      data: {code}, headers: {Origin:new URL(url).origin},
    });
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).code).toBe("ASSESSMENT_MINING_REQUIRED");
    const [repair] = await Promise.all([
      visitor.waitForEvent("page"),
      phone.getByRole("button", { name: "거래·채굴 다시 열기", exact: true }).click(),
    ]);
    await expect(repair).toHaveURL(/repair=1#wallet$/);
    await expect(repair.getByRole("complementary",{name:"실습 가이드"})).toContainText("첫 지갑의 이름을 입력");
    await expect(tamperEntry).toBeDisabled();
    for (const name of ["보내는 지갑","받는 지갑"]) {
      await repair.locator("#wallet-name").fill(name);
      await repair.locator("#wallet-create").click();
      await expect(repair.locator("#wallet-list").getByText(name,{exact:true})).toBeVisible();
    }
    const pickTab = (tab:string) => repair.locator("#primary-nav [data-page="+tab+"]").click();
    await pickTab("mining");
    await repair.locator("#mining-fast").click();
    await expect(repair.locator("#mining-status")).toContainText("성공");
    await pickTab("transaction");
    await repair.locator("#tx-from").selectOption({label:"보내는 지갑"});
    await repair.locator("#tx-to").selectOption({label:"받는 지갑"});
    await repair.locator("#tx-amount").fill("20");
    await repair.locator("#tx-prepare").click();
    await repair.locator("#tx-sign").click();
    await repair.locator("#tx-submit").click();
    expect((await phone.request.get("/assessment/lab/readiness?code="+code)).status()).toBe(200);
    expect((await (await phone.request.get("/assessment/lab/readiness?code="+code)).json()).ready).toBe(false);
    await pickTab("mempool");
    await pickTab("mining");
    await repair.locator("#mining-fast").click();
    await expect(repair.getByRole("complementary",{name:"실습 가이드"})).toContainText("확정 잔액");
    await pickTab("wallet");
    const closeRepair = repair.waitForEvent("close");
    await Promise.all([closeRepair, repair.getByRole("link",{name:"설문으로 돌아가기",exact:true}).click().catch(error => {
      if (!repair.isClosed() || !/Target page, context or browser has been closed/.test(error.message)) throw error;
    })]);
    await expect(phone).toHaveURL(url);
    await expect(tamperEntry).toBeEnabled();
    await expect(recovery).toHaveValue("보완 실습을 열기 전에 적은 메모");
    const [tamperLab] = await Promise.all([visitor.waitForEvent("page"), tamperEntry.click()]);
    await expect(tamperLab).toHaveURL(/variant=original.*guide=task2.*#chain$/);
    await expect(tamperLab.getByRole("heading", { name: "블록·변조", level: 1, exact: true })).toBeVisible();
    await tamperLab.close();
    await phone.getByRole("radio", { name: "도움 후 완료" }).check();
    await recovery.fill("끝 블록 해시가 일치했다.");
    await phone.getByLabel("왜 실패했나요? 한 문장으로 적어 주세요.").fill("거래 금액이 변경되었다.");
    await next.click();
    await expect(title("넌스 찾기")).toBeVisible();
    await expect(phone.locator("#assessment-stage img")).toHaveCount(0);
    await expect(phone.getByText(/실습 탭의 ‘메시지’ 칸에 붙여넣고/)).toBeVisible();
    await expect(phone.locator("#assessment-stage").getByText(/CPU/)).toHaveCount(0);
    const studyMessage = phone.getByLabel("사용할 메시지", { exact: true });
    await expect(studyMessage).toHaveValue("mini-bitcoin-nonce-study-01");
    await expect(studyMessage).not.toBeEditable();
    await visitor.grantPermissions(["clipboard-read", "clipboard-write"]);

    const nonceNotes = phone.getByLabel("받은 도움 또는 막힌 부분 (선택)");
    await nonceNotes.fill("넌스 탭을 열기 전에 적은 메모");
    const [finder] = await Promise.all([
      visitor.waitForEvent("page"),
      phone.getByRole("link", { name: "넌스 찾기 열기 (새 탭)", exact: true }).click(),
    ]);
    await expect(finder).toHaveURL(new URL("/hashcash?" + new URLSearchParams({ assessment: firstState.session.id, assessmentRound: code! }), url).href);
    await expect(phone).toHaveURL(url);
    await expect(nonceNotes).toHaveValue("넌스 탭을 열기 전에 적은 메모");
    await expect(finder.locator("#nonce-mode")).toHaveValue("auto");
    const nonceMessage = finder.locator("#nonce-message");
    const beginSearch = finder.getByRole("button", { name: "탐색 시작" });
    await expect(nonceMessage).toHaveValue("");
    await expect(nonceMessage).toHaveAttribute("placeholder", /설문에서 복사한 메시지/);
    await expect(beginSearch).toBeDisabled();
    await expect(finder.locator("#nonce-message-hint")).toHaveText("설문 탭에서 ‘사용할 메시지’를 복사해 오세요.");
    await nonceMessage.fill("다른 실습 메시지");
    await expect(beginSearch).toBeDisabled();
    await expect(finder.getByText(/설문에서 지정한 메시지와 달라요/)).toBeVisible();
    await beginSearch.locator("xpath=ancestor::form").evaluate((form) => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await expect(nonceMessage).toBeFocused();
    await expect(finder.getByTestId("nonce-status")).toHaveText("입력 후 시작하세요");
    await expect(phone.getByRole("group", { name: "난이도 2", exact: true }).getByLabel("찾은 넌스")).toHaveValue("");
    await visitor.grantPermissions(["clipboard-read", "clipboard-write"]);
    await phone.bringToFront();
    await phone.getByRole("button", { name: "메시지 복사", exact: true }).click();
    await expect(phone.getByText("메시지를 복사했습니다.", { exact: true })).toBeVisible();
    const copiedMessage = await phone.evaluate(() => navigator.clipboard.readText());
    expect(copiedMessage).toBe(await studyMessage.inputValue());

    await finder.bringToFront();
    await nonceMessage.fill(copiedMessage);
    await expect(beginSearch).toBeEnabled();
    await expect(finder.getByText(/설문에서 지정한 메시지와 달라요/)).toHaveCount(0);
    for (const difficulty of [2, 3]) {
      await finder.locator("#nonce-difficulty").fill(String(difficulty));
      await finder.getByRole("button", { name: "탐색 시작" }).click();
      await expect(finder.getByText(`난이도 ${difficulty} 결과를 평가 탭으로 보냈습니다.`)).toBeVisible();
      await expect(finder.getByTestId("nonce-hash")).toHaveText(new RegExp("^" + "0".repeat(difficulty) + "[a-f0-9]+$"));
      await expect(finder.getByTestId("nonce-backend")).toHaveText(/^(CPU|GPU|CPU\+GPU)$/);
      const proof = phone.getByRole("group", { name: "난이도 " + difficulty, exact: true });
      await expect(proof.getByLabel("찾은 넌스")).toHaveValue(await finder.getByTestId("nonce-value").innerText());
      await expect(proof.getByLabel("SHA-256 해시")).toHaveValue(await finder.getByTestId("nonce-hash").innerText());
      await expect(proof.getByLabel("시도 횟수")).toHaveValue((await finder.getByTestId("nonce-checked").innerText()).replace(/[^0-9]/g, ""));
      await expect(proof.getByText("실행 기록 확인 완료", { exact: true })).toBeVisible();
    }
    const manualAttempts = phone.getByRole("group", { name: "난이도 2", exact: true }).getByLabel("시도 횟수");
    await manualAttempts.fill("999");
    await finder.locator("#nonce-difficulty").fill("2");
    await finder.getByRole("button", { name: "탐색 시작" }).click();
    await expect(finder.getByText("난이도 2 결과를 평가 탭으로 보냈습니다.")).toBeVisible();
    await expect(manualAttempts).toHaveValue("999");
    await expect(phone.locator("#assessment-proof-2")).toHaveText("정답 확인 · 실행 기록 미확인");
    await expect(finder.locator("#nonce-progress")).toContainText("난이도 2 정답 확인 · 실행 기록 미확인");
    await finder.close();
    await expect(title("넌스 찾기")).toBeVisible();
    await expect(phone.locator("#assessment-stage img")).toHaveCount(0);
    await expect(nonceNotes).toHaveValue("넌스 탭을 열기 전에 적은 메모");
    expect(await phone.evaluate(() => performance.timeOrigin)).toBe(assessmentPageStartedAt);
    await phone.getByRole("radio", { name: "독립 완료" }).check();
    const warnings: string[] = [];
    phone.once("dialog", async d => { warnings.push(d.message()); await d.dismiss(); });
    await next.click();
    await expect.poll(() => warnings.length).toBe(1);
    expect(warnings[0]).toContain("난이도 2의 정답은 맞지만");
    await expect(title("넌스 찾기")).toBeVisible();
    await expect(manualAttempts).toHaveValue("999");
    phone.once("dialog", d => d.accept());
    await next.click();
    await expect(title("사후 평가")).toBeVisible();
    for (const [index, value] of ["1", "2", "1", "2", "3", "1"].entries()) {
      await choice(index + 1, value).check();
    }
    await phone.getByLabel("이유 (선택)", { exact: true }).first().fill("두 코드가 모두 M4다.");
    await phone.locator('input[name="basic-rating-0"][value="4"]').check();
    await expect(phone.getByText("실습 안내를 보고 다음에 무엇을 해야 할지 알 수 있었다.", { exact: true })).toHaveCount(2);
    await phone.getByRole("radio", { name: "안내를 보지 않음", exact: true }).first().check();
    await phone.getByLabel("어느 화면에서 막혔나요? (선택)").first().fill('블록·변조, "거래" 선택\n다음 버튼을 찾기 어려웠어요.');
    await phone.getByLabel("그때 어떤 안내나 도움이 필요했나요? (선택)").first().fill("비교할 코드 위치");
    await phone.getByLabel("그때 어떤 안내나 도움이 필요했나요? (선택)").last().fill("=1+1");
    await phone.getByRole("button", { name: "제출 확인" }).click();
    const firstSubmit = phone.waitForRequest((request) => request.url().endsWith("/assessment/api/advance"));
    await phone.getByRole("button", { name: "최종 제출" }).click();
    const submission = (await firstSubmit).postDataJSON();
    await expect(title("제출 완료")).toBeVisible();
    const repeated = await visitor.request.post("/assessment/api/advance", { data: submission, headers: { Origin: new URL(url).origin } });
    expect(repeated.status()).toBe(200);
    await phone.reload();
    await expect(title("제출 완료")).toBeVisible();
    await expect(page.locator("#totals .metric").nth(1).locator("strong")).toHaveText("1");
    await page.getByRole("button", { name: /^테스트 별명/ }).click();
    await expect(page.getByText("이유 · 연결이 끊긴 동안 적은 코드 비교")).toBeVisible();
    await expect(page.getByText(/사전 2.00 \/ 사후 4.00 \/ 변화 2.00/)).toBeVisible();
    await expect(page.locator('select[name="pre-0"]')).toHaveCount(0);
    await page.locator('select[name="pre-2"]').selectOption("1");
    await page.locator('select[name="post-2"]').selectOption("1");
    await page.getByRole("button", { name: "채점 저장" }).click();
    await expect(page.getByText(/사전 6.00 \/ 사후 7.00 \/ 변화 1.00/)).toBeVisible();
    await expect(page.getByText("4.00 / 5 · 1명", { exact: true })).toBeVisible();
    const anonymousDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "익명 CSV 저장" }).click();
    const anonymous = await readFile(await (await anonymousDownload).path(), "utf8");
    expect(anonymous).toContain('"기초 사전","기초 사후","넌스 사전","넌스 사후"');
    expect(anonymous).toContain('"송금·채굴 수행 기록","변조·복구 수행 기록"');
    expect(anonymous).toContain('"넌스 2 실행 기록","넌스 3 실행 기록"');
    expect(anonymous).toContain('"실행 미확인","실행 확인"');
    expect(anonymous).toContain('"6","7"');
    for (const privateValue of [firstState.session.id, "참가번호", "경과(초)", "실패 이유", "서술 답변", "테스트 별명", "거래 금액이 변경되었다.", "두 코드가 모두 M4다.", "비교할 코드 위치", "넌스 탭을 열기 전에 적은 메모"]) {
      expect(anonymous).not.toContain(privateValue);
    }
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "운영자용 CSV 저장" }).click();
    const exported = await download;
    expect(exported.suggestedFilename()).toMatch(/\.csv$/);
    const csv = await readFile(await exported.path(), "utf8");
    const [header] = csv.split("\r\n");
    expect(header).toContain('"변조·복구 실패 이유","기초 실습 막힌 화면","기초 실습 필요한 도움","넌스 찾기 막힌 화면","넌스 찾기 필요한 도움"');
    expect(header).toContain('"사전 평가 3번 서술 답변"');
    expect(header).toContain('"사후 평가 3번 서술 답변"');
    expect(csv).toContain('"거래 금액이 변경되었다.","블록·변조, ""거래"" 선택\n다음 버튼을 찾기 어려웠어요.","비교할 코드 위치","","\'=1+1"');
    expect(csv).toContain('"연결이 끊긴 동안 적은 코드 비교"');
    expect(csv).toContain('"두 코드가 모두 M4다."');
    expect(csv).toContain('"넌스 탭을 열기 전에 적은 메모"');
    expect(csv).not.toContain("테스트 별명");
    expect(csv).not.toContain("다른 참가자");
    await page.getByRole("button", { name: "응답 삭제", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "응답 삭제", exact: true });
    await expect(confirm.getByText("테스트 별명", { exact: true })).toBeVisible();
    await confirm.getByRole("button", { name: "삭제 확인", exact: true }).click();
    await expect(page.getByRole("button", { name: /^테스트 별명.*제출 완료/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^다른 참가자/ })).toBeVisible();
    await expect(page.locator("#totals .metric").nth(1).locator("strong")).toHaveText("0");
    await page.getByRole("button", { name: "테스트 별명 응답 복원", exact: true }).click();
    await expect(page.locator("#totals .metric").nth(1).locator("strong")).toHaveText("1");

    let advanced = secondState.session;
    for (const data of [
      { choices: ["1", "2", "1", "3", "2", "1"] },
      { outcome: "incomplete" }, { outcome: "incomplete" }, { outcome: "incomplete" },
      { choices: ["2", "4", "4", "4", "4", "4"] },
    ]) {
      const response = await other.request.post("/assessment/api/advance", {
        data: { code, phase: advanced.phase, revision: advanced.revision, data },
      });
      expect(response.ok()).toBe(true);
      advanced = (await response.json()).session;
    }
    const basicStats = page.locator("#mode-stats section").first();
    await expect(basicStats.locator('[data-question-version="intro"]')).toContainText("사전 6.00 / 사후 7.00");
    await expect(basicStats.locator('[data-question-version="advanced"]')).toContainText("사전 6.00 / 사후 2.00");

    const legacyFailure = '이전 응답, "연결 검사" 실패\n직전 블록 해시가 달랐어요.';
    await page.route("**/assessment/api/admin/rounds/*/responses", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      const legacy = data.responses.find((row: { id: string }) => row.id === advanced.id);
      // The old submission used a single field and had no dedicated reason key.
      legacy.records.task2.failure = legacyFailure;
      delete legacy.records.task2.failure_reason;
      await route.fulfill({response, json: data});
    });
    await page.reload();
    await expect(page.locator("#totals .metric").nth(1).locator("strong")).toHaveText("2");
    const legacyDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "운영자용 CSV 저장" }).click();
    const revisedCsv = await readFile(await (await legacyDownload).path(), "utf8");
    expect(revisedCsv).toContain('"' + legacyFailure.replaceAll('"', '""') + '"');
  } finally {
    await visitor.close();
    await other.close();
  }
});

test("a blocked lab tab leaves the assessment draft editable", async ({ page }) => {
  const login = await page.request.post("/assessment/api/admin/login", {
    data: { password: "assessment-browser-test-only" },
  });
  expect(login.ok()).toBe(true);
  const response = await page.request.post("/assessment/api/admin/rounds", {
    data: { title: "팝업 차단 점검" },
  });
  expect(response.ok()).toBe(true);
  const { round } = await response.json();
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.goto("/assessment/join/" + round.code);
  const invite = page.url();
  await page.getByLabel("별명", { exact: true }).fill("팝업 점검");
  await page.getByLabel("블록체인 실습 경험").selectOption("none");
  await page.getByRole("button", { name: "동의하고 참여" }).click();
  await expect(page.getByRole("heading", { name: "사전 평가", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "다음 단계", exact: true }).click();
  await page.getByRole("dialog",{name:"사전 평가를 마치고 넘어갈까요?"}).getByRole("button",{name:"실습으로 넘어가기"}).click();
  const notes = page.getByLabel("채굴 전 대기열과 두 지갑의 잔액");
  await notes.fill("팝업 차단 전 초안");
  await page.getByRole("button", { name: "채굴 실습 열기", exact: true }).click();
  await expect(page.getByText("브라우저에서 새 탭을 열지 못했습니다. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(invite);
  await expect(notes).toHaveValue("팝업 차단 전 초안");
  await expect(notes).toBeEditable();
});
