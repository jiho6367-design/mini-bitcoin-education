import { expect, test } from "./team-test";
import type { LabSnapshot } from "../src/api/types";

test("보관함 링크는 본인 기록만 보여 주고 실습 파일은 다른 브라우저에 독립된 사본을 만든다",
  { tag: "@personal-beta" }, async ({ browser, page, baseURL }, info) => {
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    const archiveURL = "/advanced?archive=1";
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/advanced");
    await page.getByRole("button", { name: "예제 실습 시작" }).click();
    const action = (name: string) => page.locator('[data-action="' + name + '"]');
    await action("amount").fill("38");
    await action("fee").fill("3");
    await expect(page.getByTestId("payment-preview")).toContainText("송금 38 + 거스름돈 59 + 수수료 3");
    // The selected mode must not reload the app or discard the composer's fields.
    await page.getByRole("link", { name: "통합 실습 베타" }).click();
    await page.getByRole("button", { name: /지갑·거래로 이동/ }).click();
    await expect(action("amount")).toHaveValue("38");
    await action("draft").click();
    await action("sign").click();
    const submission = page.waitForResponse(r => r.url().endsWith("/nodes/A/transactions"));
    await action("submit").click();
    const { lab }: {lab: LabSnapshot} = await (await submission).json();
    const txid = lab.nodes.A.mempool[0].id;
    const source = lab.storage!.id;
    await expect(page.getByTestId("journey-received")).toContainText("1 / 3");
    await page.getByRole("button", { name: "저장된 실습", exact: true }).click();
    await expect(page.locator(".archive-item")).toHaveCount(1);
    const close = page.getByRole("button", { name: "목록 닫기" });
    await expect(close).toBeFocused();
    await expect(page.getByRole("button", { name: "지금 저장" })).toBeInViewport({ ratio: 0.99 });
    await page.screenshot({ path: info.outputPath("practice-files-pc.png"), scale: "css" });
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "실습 파일 저장" }).click();
    const file = await downloading;
    expect(file.suggestedFilename()).toMatch(/\.btclab$/);
    const chunks: Buffer[] = [];
    for await (const part of await file.createReadStream()) chunks.push(part);
    const buffer = Buffer.concat(chunks);
    expect(buffer.length).toBeGreaterThan(36);
    expect(buffer.includes(txid)).toBe(false);
    const other = await browser.newContext({ baseURL, viewport: { width: 320, height: 640 },
      isMobile: true, hasTouch: true, colorScheme: "dark" });
    try {
      const phone = await other.newPage();
      phone.on("pageerror", e => errors.push(e.message));
      const requests: string[] = [];
      phone.on("request", req => { if (req.method() !== "GET") requests.push(req.method()); });
      await phone.goto(archiveURL);
      const archive = phone.getByRole("region", { name: "실습 저장소" });
      const row = archive.locator(".archive-item");
      await expect(archive).toContainText("이 브라우저에서 열 수 있는 기록이 없습니다");
      await expect(row).toHaveCount(0);
      await expect(archive.getByRole("button", { name: "다음 기록" })).toHaveCount(0);
      await expect(phone.locator(".practice-coach")).toHaveCount(0);
      expect(requests).toHaveLength(0);
      const receive = async (bytes: Buffer) => {
        const choose = phone.waitForEvent("filechooser");
        await archive.getByRole("button", { name: "실습 파일 불러오기" }).tap();
        await (await choose).setFiles({ name: "내 실습.btclab", mimeType: "application/octet-stream", buffer: bytes });
      };
      const confirm = archive.getByRole("button", { name: "새 기록으로 복원" });
      await receive(buffer);
      await expect(confirm).toBeEnabled();
      await archive.getByRole("button", { name: "취소", exact: true }).tap();
      expect(requests).toHaveLength(0);
      if (baseURL?.startsWith("http://127.0.0.1:")) {
        await receive(buffer.subarray(0, -1));
        await confirm.tap();
        await expect(archive.getByRole("alert")).toContainText("기존 기록은 그대로");
        await expect(archive.getByRole("alert")).toBeInViewport();
        await expect(row).toHaveCount(0);
        await archive.getByRole("button", { name: "취소", exact: true }).tap();
      }
      await receive(buffer);
      await confirm.scrollIntoViewIfNeeded();
      await phone.screenshot({ path: info.outputPath("practice-files-mobile.png"), scale: "css" });
      await confirm.tap();
      await expect(row).toHaveCount(1);
      await expect(archive).toContainText("저장 완료");
      await expect(row).toContainText("일반 거래 1개");
      expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await row.scrollIntoViewIfNeeded();
      const view = row.getByRole("button", { name: "결과 보기" });
      const resume = row.getByRole("button", { name: "이어 하기" });
      const first = (await view.boundingBox())!;
      const second = (await resume.boundingBox())!;
      expect(first.x + first.width).toBeLessThan(second.x);
      expect(Math.min(first.height, second.height)).toBeGreaterThanOrEqual(44);
      await phone.screenshot({ path: info.outputPath("practice-restored-mobile.png"), scale: "css" });
      await archive.getByText("이름·날짜로 찾기").tap();
      await archive.getByLabel("저장 기록 검색").fill("없는 기록");
      await archive.getByRole("button", { name: "검색", exact: true }).tap();
      await expect(row).toHaveCount(0);
      await expect(archive).toContainText("검색 결과 0개");
      await archive.getByRole("button", { name: "전체 기록 보기" }).tap();
      await expect(row).toHaveCount(1);
      await view.tap();
      await expect(row.locator("iframe")).toBeInViewport();
      await row.getByRole("button", { name: "결과 닫기" }).tap();
      // WebKit can cancel a pending status request before the old page is
      // hidden. Recreate the slower navigation on loopback only.
      const delayed = browser.browserType().name() === "webkit" && baseURL?.startsWith("http://127.0.0.1:");
      if (delayed) {
        await phone.route("**/practices/*/status", () => {
          // Hold exactly one request for the browser to cancel. A delayed
          // continue() would attempt to handle an already-cancelled route.
        }, { times: 1 });
        await phone.route("**/advanced?archive=1", async route => {
          await new Promise(resolve => setTimeout(resolve, 500));
          await route.continue();
        }, { times: 1 });
      }
      const checking = delayed && phone.waitForRequest(r => r.url().endsWith("/status"));
      const cancelled = delayed && phone.waitForEvent("requestfailed", r => r.url().endsWith("/status"));
      const opened = phone.waitForResponse(r => r.url().endsWith("/resume"));
      await resume.tap();
      const copy = (await (await opened).json()).lab as LabSnapshot;
      expect(copy.storage?.id).not.toBe(source);
      expect(copy.nodes.A.mempool[0].id).toBe(txid);
      await expect(phone).toHaveURL(/\/advanced$/);
      await expect(phone.getByTestId("journey-included")).toContainText("0 / 3");
      await expect(phone.getByTestId("journey-received")).toContainText("1 / 3");
      await expect(phone.getByRole("region", { name: "거래 여정" })).toContainText("59");
      if (checking) await checking;
      await phone.goto(archiveURL);
      if (cancelled) await cancelled;
      await expect(row).toHaveCount(1);
      await expect(row).toContainText("복원 ·");
      await phone.getByRole("link", { name: "통합 실습 베타" }).tap();
      await expect(phone).toHaveURL(/\/advanced$/);
      await expect(phone.getByRole("button", { name: "저장된 실습", exact: true })).toHaveAttribute("aria-expanded", "false");
      await expect(phone.getByRole("region", { name: "학습 안내", exact: true })).toBeVisible();
    } finally {
      await other.close();
    }
    await page.goto(archiveURL);
    await expect(page.locator(".archive-item")).toHaveCount(1);
    await expect(page.locator(".archive-item")).not.toContainText("복원 ·");
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "저장된 실습", exact: true })).toBeFocused();
    await expect(page).toHaveURL(/\/advanced$/);
    expect(errors).toEqual([]);
  });
