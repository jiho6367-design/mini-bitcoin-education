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
