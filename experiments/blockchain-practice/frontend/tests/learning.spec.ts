import { expect, test, type Page } from "./team-test";

async function capture(page: Page, path: string) {
  // 전체 페이지 캡처 시 고정 사이드바와 화면 밖 skip link의 위치를 일치시킨다
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path, fullPage: true });
}

const navigate = async (page: Page, title: string) => {
  await page
    .getByRole("navigation", { name: "실습 화면" })
    .getByRole("button", { name: new RegExp(title) })
    .click();
  if (title === "채굴")
    await page
      .getByText("한 채굴자의 계산 자세히 실험하기", { exact: true })
      .click();
};
async function start(page: Page, difficulty = "1") {
  await page.goto("/advanced");
  await page
    .getByLabel("실습 난이도", { exact: true })
    .selectOption(difficulty);
  await page.getByRole("button", { name: "예제 실습 시작" }).click();
}
async function send(page: Page, amount = "30") {
  await page.getByLabel("송금액").fill(amount);
  await page.getByRole("button", { name: "1. 거래 작성", exact: true }).click();
  await page.getByRole("button", { name: "2. 전자서명", exact: true }).click();
  await page.getByRole("button", { name: "3. 검증·전파", exact: true }).click();
  await expect(
    page.getByText("✓ 거래가 승인되었습니다", { exact: false }),
  ).toBeVisible();
}
async function mine(page: Page) {
  await navigate(page, "채굴");
  await page
    .getByRole("button", { name: "연속 채굴 시작", exact: true })
    .click();
  await expect(page.getByText("✓ 채굴 성공 ·", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "노드 전파 확인" }).click();
  await page.getByRole("checkbox", { name: "메시지 자동 전달" }).check();
  await expect(
    page.getByRole("heading", { name: "전달 대기열 · 0", exact: true }),
  ).toBeVisible();
}

test("지갑 → 서명 → 검증 → PoW → 3개 노드 → 변조의 전체 흐름", { tag: "@personal-beta" }, async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/advanced");
  await capture(page, testInfo.outputPath("01-home.png"));
  await start(page);
  await expect(page.getByTestId("balance-0")).toHaveText("100코인");
  await send(page);
  await expect(page.getByTestId("balance-0")).toHaveText("100코인");
  await expect(page.getByTestId("journey-allocation")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ has: page.getByTestId("presence-A") })).toHaveAttribute("data-state", "pending");
  const viewport = page.viewportSize();
  if (viewport && viewport.width <= 390) {
    await page.setViewportSize({ width: 320, height: viewport.height });
    const journey = page.getByRole("region", { name: "거래 여정" });
    await expect(journey).toBeVisible();
    await expect(page.getByTestId("journey-allocation")).toBeVisible();
    await expect.poll(() => journey.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1;
    })).toBe(true);
    await journey.screenshot({ path: testInfo.outputPath("journey-320.png") });
    await page.setViewportSize(viewport);
  }
  await navigate(page, "노드·블록체인");
  await page.getByRole("button", { name: "잘못된 PoW 블록 수신 실험" }).click();
  await expect(page.getByText("POW", { exact: true })).toBeVisible();
  await navigate(page, "지갑·거래");
  await capture(page, testInfo.outputPath("02-wallet.png"));
  await navigate(page, "검증·Mempool");
  await expect(
    page.getByRole("heading", { name: "Node A", exact: true }),
  ).toBeVisible();
  await mine(page);
  for (const id of ["A", "B", "C"]) {
    await expect(page.getByRole("listitem").filter({ has: page.getByTestId(`presence-${id}`) })).toHaveAttribute("data-state", "included");
    await page.getByLabel("관찰 노드", { exact: true }).selectOption(id);
    await navigate(page, "지갑·거래");
    await expect(page.getByTestId("balance-0")).toHaveText("69코인");
    await expect(page.getByTestId("balance-1")).toHaveText("30코인");
    await navigate(page, "노드·블록체인");
  }
  await capture(page, testInfo.outputPath("03-network.png"));
  // 두 번째 블록을 만들고 과거 블록과 후속 블록의 연결을 검사한다
  await navigate(page, "지갑·거래");
  await send(page, "10");
  await mine(page);
  await navigate(page, "변조 실험");
  // Observing the newest transfer defaults to #2. Explicitly target #1
  // to compare its link with the following block.
  await expect(page.getByLabel("변조할 블록")).toHaveValue("2");
  await page.getByLabel("변조할 블록").selectOption("1");
  await page
    .getByRole("button", { name: "복사본 변조·검증", exact: true })
    .click();
  await expect(
    page.getByText("TRANSACTIONS_HASH", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "해시만 재계산", exact: true })
    .click();
  await expect(
    page
      .locator(".diagnostics li")
      .filter({ hasText: "다음 블록의 Previous Hash 연결" }),
  ).toContainText("✕ 실패");
  await capture(page, testInfo.outputPath("04-tamper.png"));
  await navigate(page, "지갑·거래");
  await expect(page.getByTestId("balance-0")).toHaveText("58코인");
  await expect(page.getByTestId("balance-1")).toHaveText("40코인");
  expect(errors).toEqual([]);
});

test("한 블록에서 관찰한 거래만 변조하고 원래 잔액과 비교한다", { tag: "@personal-beta" }, async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  await send(page);
  await mine(page);
  await navigate(page, "지갑·거래");
  await send(page, "7");
  const observed = page.getByRole("combobox", { name: "관찰 거래", exact: true });
  const first = await observed.inputValue();
  await page.locator('[data-action="sender"]').selectOption({ label: "Bob" });
  await page.locator('[data-action="receiver"]').selectOption({ label: "Alice" });
  await send(page, "13");
  const second = await observed.inputValue();
  expect(second).not.toBe(first);
  await mine(page);
  await navigate(page, "변조 실험");
  const transaction = page.getByRole("combobox", { name: "변조할 거래", exact: true });
  const apply = page.locator('[data-action="tamper"]');
  const amount = page.locator('[data-action="tamper-amount"]');
  await expect(transaction).toHaveValue(second);
  await amount.fill("13");
  await expect(apply).toBeDisabled();
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await amount.fill("77");
  await apply.click();
  await expect(page.getByTestId("tamper-change")).toContainText("13 → 77");
  const review = page.getByRole("region", { name: "실습 복습" });
  await review.getByText("3문제로 복습하기").click();
  await review.getByText("세 노드의 대기열에 있다").click();
  await review.getByText("다음 문제").click();
  await expect(review).toContainText("송금액은 13코인");
  await expect(review).toContainText("거스름돈은 16코인");
  const checks = page.locator(".diagnostics li");
  await expect(checks.filter({ hasText: "거래 전자서명" })).toContainText("실패");
  await page.getByRole("button", { name: "해시만 재계산" }).click();
  await expect(checks.filter({ hasText: "거래 목록 해시" })).toContainText("실패 → ✓ 일치");
  await expect(checks.filter({ hasText: "거래 전자서명" })).toContainText("실패");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.screenshot({ path: info.outputPath("tamper-compare.png"), scale: "css" });
  await transaction.selectOption(first);
  await expect(page.getByTestId("tamper-change")).toHaveCount(0);
  await apply.click();
  await expect(page.getByTestId("tamper-change")).toContainText("7 → 77");
  await expect(observed).toHaveValue(second);
  await navigate(page, "지갑·거래");
  await expect(page.getByTestId("balance-0")).toHaveText("74코인");
  await expect(page.getByTestId("balance-1")).toHaveText("23코인");
});

test("잔액 부족·잘못된 서명·이중 지출의 이유를 보여준다", async ({ page }) => {
  await start(page);
  await page.getByLabel("송금액").fill("101");
  await page.getByRole("button", { name: "1. 거래 작성", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("잔액 부족");
  await send(page);
  await page.getByRole("button", { name: "잘못된 서명 실험" }).click();
  await expect(page.getByText("SIGNATURE", { exact: true })).toBeVisible();
  // 다른 노드의 두 번의 자동 수신 후에도 선택 노드의 실패 설명을 유지해야 한다
  await page.waitForTimeout(1600);
  await expect(page.getByText("SIGNATURE", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "이중 지출 실험" }).click();
  await expect(page.getByText("DOUBLE_SPEND", { exact: true })).toBeVisible();
  await expect(page.getByTestId("balance-0")).toHaveText("100코인");
});

test("수동 전달은 한 노드씩 반영되고 미수신 노드도 독립 채굴할 수 있다", async ({
  page,
}) => {
  await start(page);
  await navigate(page, "노드·블록체인");
  await page.getByRole("checkbox", { name: "메시지 자동 전달" }).uncheck();
  await navigate(page, "지갑·거래");
  await send(page);
  await navigate(page, "노드·블록체인");
  await expect(
    page.getByRole("heading", { name: "전달 대기열 · 2" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "메시지 1개 전달" }).click();
  await expect(
    page.getByRole("heading", { name: "전달 대기열 · 1" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "메시지 1개 전달" }).click();
  await navigate(page, "채굴");
  await page
    .getByRole("button", { name: "연속 채굴 시작", exact: true })
    .click();
  await expect(page.getByText("✓ 채굴 성공 ·", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "노드 전파 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "전달 대기열 · 2" }),
  ).toBeVisible();
  await page.getByLabel("관찰 노드", { exact: true }).selectOption("B");
  await navigate(page, "채굴");
  await expect(
    page.getByRole("button", { name: "연속 채굴 시작", exact: true }),
  ).toBeEnabled();
  await navigate(page, "노드·블록체인");
  await page.getByRole("button", { name: "메시지 1개 전달" }).click();
  await page.getByRole("button", { name: "메시지 1개 전달" }).click();
  await navigate(page, "지갑·거래");
  await expect(page.getByTestId("balance-0")).toHaveText("69코인");
});

test("직접 지갑 생성·새로고침·새 실습 난이도 선택", async ({ page }) => {
  await page.goto("/advanced");
  await page
    .getByRole("button", { name: "직접 시작: Alice 지갑 생성", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Bob 지갑 생성", exact: true })
    .click();
  await page.getByRole("button", { name: "생성한 지갑으로 시작" }).click();
  await page.getByRole("button", { name: "＋ 지갑 추가", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "학생 3", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("balance-2")).toHaveText("0코인");
  await page.getByRole("button", { name: "저장 후 나가기 ↺", exact: true }).click();
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await expect(page.getByTestId("balance-0")).toHaveText("100코인");
  await page.getByRole("button", { name: "저장 후 나가기 ↺", exact: true }).click();
  await page.getByRole("button", { name: "나가기 확인", exact: true }).click();
  await page.getByLabel("실습 난이도", { exact: true }).selectOption("4");
  await page.getByRole("button", { name: "예제 실습 시작" }).click();
  await navigate(page, "채굴");
  await expect(page.getByText("1 / 65,536", { exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "예제 실습 시작" }),
  ).toBeVisible();
});

test("설치 후 실습은 외부 네트워크 없이 실행되며 화면이 가로로 넘치지 않는다", async ({
  page,
}, testInfo) => {
  const external: string[] = [];
  const origin = new URL(testInfo.project.use.baseURL!).origin;
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("http") && new URL(url).origin !== origin) {
      external.push(url);
      return route.abort();
    }
    return route.continue();
  });
  await start(page);
  await send(page);
  await mine(page);
  for (const width of [1440, 1366, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const titleLines = await page.locator(".sidebar .brand span:last-child").evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element.firstChild!);
      return range.getClientRects().length;
    });
    expect(titleLines, "The Korean title should fit on one line").toBe(1);
    for (const selector of [".sidebar nav", ".learning-flow"]) {
      expect(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    for (const title of ["지갑·거래", "채굴", "노드·블록체인", "변조 실험"]) {
      await navigate(page, title);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    await capture(page, testInfo.outputPath(`responsive-${width}.png`));
  }
  expect(external).toEqual([]);
});

test("키보드로 본문과 나가기 확인을 조작한다", async ({ page }) => {
  await page.goto("/advanced");
  await expect(
    page.getByRole("link", { name: "본문으로 바로가기" }),
  ).toBeAttached();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "본문으로 바로가기" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await start(page);
  await page.getByRole("button", { name: "저장 후 나가기 ↺", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "나가기 확인", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "취소", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "나가기 확인", exact: true }),
  ).toBeHidden();
});

test("선택 거래의 작성·서명·실패 검증·Mempool·후속 거래 단계를 구분한다", async ({
  page,
}) => {
  await start(page);
  await expect(page.getByTestId("flow-0")).toHaveAttribute(
    "data-state",
    "current",
  );
  await page.getByRole("button", { name: "1. 거래 작성", exact: true }).click();
  await expect(page.getByTestId("flow-1")).toHaveAttribute(
    "data-state",
    "current",
  );
  await page.getByRole("button", { name: "2. 전자서명", exact: true }).click();
  await expect(page.getByTestId("flow-2")).toHaveAttribute(
    "data-state",
    "current",
  );
  await page.getByRole("button", { name: "잘못된 서명 실험" }).click();
  await expect(page.getByTestId("flow-2")).toHaveAttribute(
    "data-state",
    "failed",
  );
  await expect(page.getByTestId("flow-3")).toHaveAttribute(
    "data-state",
    "pending",
  );
  await page.getByRole("button", { name: "3. 검증·전파", exact: true }).click();
  await expect(page.getByTestId("learning-status")).toContainText("검증 통과");
  await expect(page.getByTestId("flow-3")).toHaveAttribute(
    "data-state",
    "current",
  );
  const doubleSpend = page
    .locator(".checks li")
    .filter({ hasText: "이중 지출" });
  await expect(doubleSpend).toContainText("사용 중인 입력이 없습니다");
  await expect(page.getByTestId("input-state")).toHaveText(
    "대기 거래에 예약됨",
  );
  await expect(page.getByTestId("output-state").first()).toHaveText(
    "대기 중 · 아직 사용 불가",
  );
  await page
    .getByRole("button", { name: "검증 결과 확인 · Mempool로 이동" })
    .click();
  await expect(page.getByTestId("flow-3")).toHaveAttribute(
    "data-state",
    "current",
  );
  await navigate(page, "지갑·거래");
  await expect(
    page.getByRole("button", { name: "2. 전자서명", exact: true }),
  ).toBeDisabled();
  await expect(page.getByTestId("flow-3")).toHaveAttribute(
    "data-state",
    "current",
  );
  await mine(page);
  await expect(page.getByTestId("flow-6")).toHaveAttribute(
    "data-state",
    "current",
  );
  await navigate(page, "지갑·거래");
  await expect(page.getByTestId("input-state")).toHaveText("소비됨");
  await expect(page.getByTestId("output-state").first()).toHaveText(
    "블록 포함 · 사용 가능",
  );
  await page.getByLabel("송금액").fill("10");
  await expect(page.getByTestId("flow-6")).toHaveAttribute(
    "data-state",
    "pending",
  );
  await page.getByRole("button", { name: "1. 거래 작성", exact: true }).click();
  await expect(page.getByTestId("flow-1")).toHaveAttribute(
    "data-state",
    "current",
  );
});

test("수동 기본값과 선택 경로·실제 FIFO 수신 경로·출발 노드를 구분한다", async ({
  page,
}) => {
  await start(page);
  await send(page);
  await navigate(page, "노드·블록체인");
  await expect(
    page.getByRole("checkbox", { name: "메시지 자동 전달" }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("heading", { name: "전달 대기열 · 2" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /경로 보기 A → C/ }).click();
  await expect(page.getByTestId("selected-message-route")).toHaveAttribute(
    "data-to",
    "C",
  );
  await expect(page.getByTestId("next-message-caption")).toContainText("A → B");
  await page.getByRole("button", { name: "메시지 1개 전달" }).click();
  await expect(page.getByTestId("recent-message-route")).toHaveAttribute(
    "data-to",
    "B",
  );
  await expect(page.getByTestId("recent-message-caption")).toContainText(
    "✓ 승인",
  );
  await page.getByRole("button", { name: "메시지 1개 전달" }).click();
  await navigate(page, "채굴");
  await page
    .getByRole("button", { name: "연속 채굴 시작", exact: true })
    .click();
  await expect(page.getByText("✓ 채굴 성공 ·", { exact: false })).toBeVisible();
  await expect(page.getByTestId("flow-5")).toHaveAttribute(
    "data-state",
    "current",
  );
  await page.getByRole("button", { name: "노드 전파 확인" }).click();
  await expect(page.getByTestId("selected-message-route")).toHaveAttribute(
    "data-kind",
    "block",
  );
  await page.getByRole("button", { name: "메시지 1개 전달" }).click();
  await expect(page.getByTestId("flow-5")).toHaveAttribute(
    "data-state",
    "current",
  );
  await page.getByRole("button", { name: "메시지 1개 전달" }).click();
  await expect(page.getByTestId("flow-6")).toHaveAttribute(
    "data-state",
    "current",
  );
  await page.getByLabel("관찰 노드", { exact: true }).selectOption("C");
  await navigate(page, "지갑·거래");
  await page
    .getByRole("combobox", { name: "보내는 지갑", exact: true })
    .selectOption({ label: "Bob" });
  await page
    .getByRole("combobox", { name: "받는 지갑", exact: true })
    .selectOption({ label: "Alice" });
  await send(page, "5");
  await navigate(page, "노드·블록체인");
  await expect(page.getByTestId("selected-message-route")).toHaveAttribute(
    "data-from",
    "C",
  );
  await expect(page.getByTestId("selected-message-route")).toHaveAttribute(
    "data-to",
    "A",
  );
  await expect(page.getByTestId("next-message-caption")).toContainText("C → A");
});

test("채굴 UI는 저속 실제 표본과 중지를 제공한다", async ({ page }) => {
  await start(page, "4");
  await send(page);
  await navigate(page, "채굴");
  await page
    .getByRole("button", { name: "천천히 학습 실행", exact: true })
    .click();
  await expect(page.getByTestId("mining-sample").first()).toBeVisible();
  await expect(page.getByText(/학습 실행 · 약 250ms/)).toBeVisible();
  // 첫 계산이 우연히 성공하면 그 실제 성공을 그대로 인정한다
  if (
    await page
      .getByRole("button", { name: "일시정지", exact: true })
      .isVisible()
  ) {
    await page.getByRole("button", { name: "일시정지", exact: true }).click();
    await expect(page.getByText("● 일시정지", { exact: true })).toBeVisible();
    const pausedAttempts = await page.getByTestId("attempts").textContent();
    await page.waitForTimeout(400);
    await expect(page.getByTestId("attempts")).toHaveText(pausedAttempts!);
    await page.getByRole("button", { name: "채굴 중지", exact: true }).click();
    await expect(page.getByText("● 중지됨", { exact: true })).toBeVisible();
  } else {
    await expect(
      page.getByText("✓ 채굴 성공 ·", { exact: false }),
    ).toBeVisible();
  }
  expect(await page.getByTestId("mining-sample").count()).toBeLessThanOrEqual(
    12,
  );
});
