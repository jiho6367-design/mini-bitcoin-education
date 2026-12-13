import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

async function fit(page: Page) {
  const overflow = await page.evaluate(() => {
    const controls = Array.from(document.querySelectorAll<HTMLElement>("button, input, textarea, select, .nonce-proof, .research-forecast, main, .research-charts"));
    return [document.documentElement.scrollWidth - innerWidth,
      ...controls.map(item => Math.max(item.getBoundingClientRect().right - innerWidth, -item.getBoundingClientRect().left))];
  });
  expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
}

test.describe("개인 넌스 연구실 @personal-beta", () => {
  test("일반 넌스 가이드는 조건과 결과를 가리지 않고 연산 방식과 시작값 변경을 구분한다", async ({ page }, info) => {
    await page.setViewportSize({ width: 1536, height: 930 });
    await page.goto("/hashcash");
    const guide = page.locator("#interactive-guide-card");
    const status = page.getByTestId("nonce-status");
    const work = page.locator("#root");
    const run = page.locator("#nonce-run");
    const unobscured = async (width: number) => {
      await expect(guide).toBeVisible();
      await expect(guide.locator(".basic-guide-label")).toHaveText("실습 가이드");
      await expect(work).toHaveClass(/with-basic-guide/);
      await expect.poll(() => page.evaluate(side => {
        const root = document.querySelector<HTMLElement>("#root")!;
        const book = root.getBoundingClientRect();
        const coach = document.querySelector("#interactive-guide-card")!.getBoundingClientRect();
        const clear = side ? book.right <= coach.left + 1 : book.bottom <= coach.top + 1;
        return clear && root.clientWidth >= root.scrollWidth - 1 && coach.top >= 0 &&
          coach.right <= innerWidth + 1 && coach.bottom <= innerHeight + 1;
      }, width >= 1320)).toBe(true);
    };
    await unobscured(1536);
    await page.locator("#nonce-message").fill("You are the best of best!!!!");
    await page.locator("#nonce-mode").selectOption("cpu");
    await page.locator("#nonce-difficulty").fill("9");
    await run.click();
    await expect(guide).toContainText("넌스 탐색 중");
    await unobscured(1536);
    await page.getByRole("button", { name: "중지", exact: true }).click();
    await page.locator("#nonce-difficulty").fill("3");
    await run.click();
    await expect(status).toHaveAttribute("data-phase", "found");
    await expect(guide).toContainText("해시 다시 검증");
    for (const [width, height] of [[1536, 930], [960, 690], [844, 390], [1320, 768]]) {
      await page.setViewportSize({ width, height });
      await page.locator(".nonce-proof").evaluate(el => el.scrollIntoView({ block: "center" }));
      await unobscured(width);
      await expect(page.getByTestId("nonce-hash")).toBeInViewport({ ratio: 0.96 });
      await expect(page.locator(".guide-pointer")).toBeHidden();
      await page.screenshot({path: info.outputPath("proof-guide-" + width + ".png"), scale: "css"});
    }
    await guide.getByRole("button", { name: "닫기" }).click();
    await expect(work).not.toHaveClass(/with-basic-guide/);
    await page.getByRole("button", { name: "실습 가이드 다시 열기" }).click();
    await unobscured(1320);
    await page.getByRole("button", { name: "해시 다시 검증", exact: true }).click();
    await expect(guide).toContainText("기본 실습 완료");
    await expect(page.getByRole("link", {name:"연산 방식 비교하기"})).toHaveAttribute("href","/hashcash?view=research");
    await page.locator("#nonce-mode").selectOption("gpu");
    await expect(status).toHaveAttribute("data-phase", "previous");
    await expect(guide).toContainText("조건 변경");
    await expect(page.getByRole("link", {name:"연산 방식 비교하기"})).toHaveCount(0);
    await page.locator("#nonce-mode").selectOption("cpu");
    await expect(status).toHaveAttribute("data-phase", "found");
    await page.locator(".nonce-options summary").click();
    await page.locator("#nonce-start").fill("2");
    await expect(status).toHaveAttribute("data-phase", "previous");
    await expect(run).toHaveClass(/guide-anchor/);
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(work).not.toHaveClass(/with-basic-guide/);
    await expect(guide).toBeInViewport();
    await expect(page.getByTestId("nonce-history-record")).toHaveCount(1);
    await fit(page);
  });

  test("공개한 난이도 10 넌스와 바로 다음 값을 한 번씩 검산하며 측정을 시작하지 않는다", async ({ page }, info) => {
    const workers: string[] = [];
    page.on("worker", worker => workers.push(worker.url()));
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/hashcash?view=research");
    await page.getByRole("link", { name: "탐색 없이 정답 검산하기" }).click();
    await page.getByRole("button", { name: "정답 검산", exact: true }).click();
    const original = "0000000000f664d568eeac3a95562bde2e593d03781308e860396ad9c9986264";
    await expect(page.getByTestId("published-hash-0")).toHaveText(original);
    await expect(page.getByTestId("published-hash-0").locator("mark")).toHaveText("0000000000");
    await page.getByRole("button", { name: "다음 값 검산" }).click();
    const changed = createHash("sha256").update("You are the best of best!!!!654147500350").digest("hex");
    await expect(page.getByTestId("published-hash-1")).toHaveText(changed);
    await expect(page.getByTestId("published-hash-0")).toHaveText(original);
    await expect(page.locator(".research-proof-checks")).toContainText("조건 미충족");
    await expect(page.getByTestId("research-status")).toHaveText("측정 준비");
    await expect(page.getByRole("button", { name: "전체 CSV 저장" })).toBeDisabled();
    await expect(page.getByTestId("research-record")).toHaveCount(0);
    expect(workers).toEqual([]);
    await fit(page);
    await page.locator("#published-proof").screenshot({ path: info.outputPath("published-proof-320.png") });
    await page.setViewportSize({ width: 960, height: 730 });
    await fit(page);
    await page.locator("#published-proof").screenshot({ path: info.outputPath("published-proof-960.png") });
    await page.goto("/hashcash?view=research#published-proof");
    await page.reload();
    await expect(page.getByRole("button", { name: "정답 검산", exact: true })).toBeInViewport();
  });

  test("작은 화면에서 비교, 중지, CSV 저장과 완주 중단은 기본 기록과 분리된다", async ({ page }, info) => {
    const requests: string[] = [];
    const errors: string[] = [];
    page.on("request", request => { if (request.url().includes("/api/")) requests.push(request.url()); });
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto("/hashcash");
    await page.getByRole("link", { name: "성능 연구실" }).click();
    await expect(page).toHaveURL(/hashcash\?view=research/);
    await expect(page.getByRole("heading", { name: "성능 연구실" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "난이도", exact: true })).toHaveValue("7");
    await expect(page.getByTestId("research-status")).toHaveText("측정 준비");
    await fit(page);
    await page.getByLabel("실험 메시지").selectOption("1");
    await page.getByRole("checkbox", { name: "GPU", exact: true }).uncheck();
    await page.getByRole("checkbox", { name: "CPU+GPU", exact: true }).uncheck();
    await page.getByLabel("반복 횟수").selectOption("3");
    await page.getByRole("button", { name: "비교 시작" }).click();
    await expect(page.getByTestId("research-checked")).not.toHaveText("0회");
    await expect(page.getByRole("button", { name: "비교 시작" })).toBeDisabled();
    await expect(page.getByText("이 속도라면 얼마나 걸릴까요?")).toBeVisible();
    await fit(page);
    await page.getByRole("button", { name: "중지", exact: true }).click();
    await expect(page.getByTestId("research-status")).toHaveText("직접 중지");
    await page.locator("summary").filter({ hasText: "전체 측정 기록" }).click();
    await expect(page.getByTestId("research-record")).toHaveCount(1);
    await expect(page.getByTestId("research-record")).toContainText("비교 제외");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "전체 CSV 저장" }).click();
    const file = await download;
    const data = await readFile(await file.path(), "utf8");
    expect(data).toContain('"stopped","0"');
    expect(data).toContain("블록체인 넌스 탐색 성능 연구");
    expect(data).not.toMatch(/participant|assessment|ticket/);
    await page.setViewportSize({ width: 390, height: 844 });
    await fit(page);
    await page.getByRole("button", { name: "완주 탐색", exact: true }).click();
    await page.getByRole("combobox", { name: "연산 방식", exact: true }).selectOption("cpu");
    await page.getByRole("button", { name: "완주 탐색 시작" }).click();
    await expect(page.getByTestId("research-status")).toHaveText("탐색 중");
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await expect(page.getByTestId("research-status")).toHaveText("화면을 떠나 중지");
    await expect(page.getByTestId("research-record")).toHaveCount(2);
    await page.setViewportSize({ width: 844, height: 390 });
    await fit(page);
    await page.screenshot({ path: info.outputPath("stopped-landscape.png"), fullPage: true });
    expect(await page.evaluate(() => localStorage.getItem("team-hashcash-history-v1"))).toBeNull();
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("설문 식별자가 있으면 연구실 쿼리보다 평가 경로를 우선한다", async ({ page }) => {
    await page.goto("/hashcash?view=research&assessment=" + "a".repeat(32) + "&assessmentRound=local_test");
    await expect(page.locator("#root")).not.toHaveClass(/with-basic-guide/);
    await expect(page.getByRole("link", { name: "성능 연구실" })).toHaveCount(0);
    await expect(page.locator("#nonce-progress")).toBeVisible();
    await expect(page.locator("#nonce-message")).toHaveValue("");
    await page.locator("#nonce-message").fill("다른 메시지");
    await expect(page.locator("#nonce-run")).toBeDisabled();
    await page.goto("/hashcash?view=research&assessment=bad");
    await expect(page.getByRole("heading", { name: "넌스 찾기", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "성능 연구실" })).toHaveCount(0);
  });

  test("첫 정답은 먼저 보이고 집계 전에는 기록이 없으며 최종 기록은 한 건이다", async ({ page }) => {
    // Delay delivery, not calculation. This isolated UI fixture never enters the study.
    await page.route("**/education-assets/assets/hashcash.worker-*.js", async route => {
      const response = await route.fetch();
      const delay = "const send = self.postMessage.bind(self); self.postMessage = m => m.type === 'found' ? setTimeout(() => send(m), 1700) : send(m);";
      await route.fulfill({ response, body: delay + "\n" + await response.text() });
    });
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto("/hashcash");
    await page.locator("#nonce-message").fill("You are the best of best!!!!");
    await page.locator("#nonce-mode").selectOption("cpu");
    await page.locator("#nonce-run").click();
    const status = page.getByTestId("nonce-status");
    await expect(status).toHaveText("정답 발견 · 계산 횟수 집계 중");
    await expect(page.getByTestId("nonce-value")).toHaveText("3055");
    await expect(page.getByTestId("nonce-history-record")).toHaveCount(0);
    await expect(page.locator("#nonce-run")).toBeDisabled();
    await expect(status).toHaveAttribute("data-phase", "found");
    await expect(page.getByTestId("nonce-history-record")).toHaveCount(1);
    await expect(page.locator(".nonce-explain")).toContainText("3,056번째");
    await fit(page);
    await page.reload();
    await expect(page.getByTestId("nonce-history-record")).toHaveCount(1);
    await expect(page.getByTestId("nonce-history-record").getByTestId("nonce-timing")).toContainText("집계 종료");
  });

  test("지원하지 않는 장치가 CPU로 바뀌어도 GPU 속도로 기록하지 않는다", async ({ page }) => {
    await page.route("**/education-assets/assets/hashcash.worker-*.js", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: 'Object.defineProperty(navigator, "gpu", { value: undefined });\n' + await response.text() });
    });
    await page.goto("/hashcash?view=research");
    await page.getByRole("button", { name: "완주 탐색", exact: true }).click();
    await page.getByRole("button", { name: "완주 탐색 시작" }).click();
    await expect(page.getByTestId("research-status")).toHaveText("장치 전환 · 비교 제외");
    await expect(page.locator(".research-charts")).toContainText("유효 0/1회");
    await fit(page);
  });
});

test("실제 WebGPU 연구실에서 난이도 7 해답과 CSV를 독립 검산한다", async ({ page }, info) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 1536, height: 1070 });
  await page.goto("/hashcash?view=research");
  await page.getByRole("button", { name: "완주 탐색", exact: true }).click();
  await page.getByRole("button", { name: "완주 탐색 시작" }).click();
  await expect(page.getByTestId("research-status")).toHaveText("정답 확인", { timeout: 80_000 });
  const nonce = await page.getByTestId("research-nonce").innerText();
  const hash = createHash("sha256").update("You are the best of best!!!!" + nonce).digest("hex");
  expect(hash.startsWith("0000000")).toBeTruthy();
  await expect(page.getByTestId("research-hash")).toHaveText(hash);
  await expect(page.locator(".nonce-after-proof")).toContainText("정답 확인 후 집계에 걸린 시간");
  await expect(page.locator(".research-charts")).toContainText("유효 1/1회");
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "전체 CSV 저장" }).click();
  const csv = await readFile(await (await file).path(), "utf8");
  expect(csv).toContain('"' + nonce + '","' + hash + '"');
  for (const width of [1536, 960, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 740 : 1000 });
    await fit(page);
    await page.screenshot({ path: info.outputPath("research-" + width + ".png"), fullPage: true });
  }
});

test("실제 30초 비교에서 제한과 완주를 구분하고 세 방식의 계산량을 검산한다", async ({ page }, info) => {
  test.skip(process.env.NONCE_TIMED_TEST !== "1", "실제 WebGPU 장치에서만 최대 90초 동안 실행");
  test.setTimeout(125_000);
  const failures: string[] = [];
  page.on("pageerror", e => failures.push(e.message));
  page.on("request", request => {
    if (request.method() !== "GET" || new URL(request.url()).pathname.includes("/api/")) {
      failures.push(request.method() + " " + new URL(request.url()).pathname);
    }
  });
  await page.setViewportSize({ width: 1536, height: 1060 });
  await page.goto("/hashcash?view=research");
  await page.getByRole("button", { name: "비교 시작" }).click();
  await expect(page.getByTestId("research-record")).toHaveCount(3, { timeout: 105_000 });
  await expect(page.getByRole("button", { name: "비교 시작" })).toBeEnabled();
  await expect(page.locator(".research-charts")).toContainText("유효 1/1회");
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "전체 CSV 저장" }).click();
  const csv = await readFile(await (await file).path(), "utf8");
  const [header, ...lines] = csv.trim().split("\r\n");
  expect(lines).toHaveLength(3);
  // The preset contains no newlines. Decode doubled quotes and device names with commas.
  const records = lines.map(line => {
    const fields = Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), match => match[1].replaceAll('""', '"'));
    expect(fields.length).toBe(header.split(",").length);
    return Object.fromEntries(header.split(",").map((key, i) => [key, fields[i]]));
  });
  expect(records.map(record => record.requested)).toEqual(["cpu", "gpu", "hybrid"]);
  expect(new Set(records.map(record => record.series)).size).toBe(1);
  expect(records[0].outcome).toBe("limit");
  expect(records.some(record => record.outcome === "found")).toBeTruthy();
  for (const r of records) {
    expect([r.start_nonce, r.difficulty, r.backend, r.included_in_rate]).toEqual(["0", "7", r.requested, "1"]);
    expect(BigInt(r.checked)).toBe(BigInt(r.cpu) + BigInt(r.gpu));
    expect(Number(r.hashes_per_second)).toBeGreaterThan(0);
    if (r.outcome === "limit") {
      expect(Number(r.wall_ms)).toBeGreaterThanOrEqual(29_900);
      expect(r.settled_ms).toBe("");
      expect(r.nonce).toBe("");
      expect(r.hash).toBe("");
    } else {
      expect(r.outcome).toBe("found");
      expect(r.hash).toBe(createHash("sha256").update(JSON.parse(r.message_json) + r.nonce).digest("hex"));
      expect(r.hash.startsWith("0000000")).toBeTruthy();
      expect(Number(r.first_proof_ms)).toBeGreaterThanOrEqual(Number(r.ready_ms));
      expect(Number(r.settled_ms)).toBeGreaterThanOrEqual(Number(r.first_proof_ms));
    }
  }
  for (const width of [1536, 960, 390, 320]) {
    await page.setViewportSize({ width, height: width < 400 ? 800 : 1060 });
    await fit(page);
    if (width === 1536) await page.locator(".research-summary").screenshot({ path: info.outputPath("compare-summary.png") });
    await page.screenshot({ path: info.outputPath("compare-" + width + ".png"), fullPage: true });
  }
  expect(failures).toEqual([]);
});
