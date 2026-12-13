import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type BrowserContext, type Locator } from "@playwright/test";
import type { LabSnapshot } from "../src/api/types";

const appDir = fileURLToPath(new URL("../..", import.meta.url));
const testKey = randomUUID();
const pythonServer = `
import logging, sys, threading
from werkzeug.serving import make_server
from app import app
logging.getLogger("werkzeug").setLevel(logging.ERROR)
server = make_server("127.0.0.1", 4196, app, threaded=True)
worker = threading.Thread(target=server.serve_forever, daemon=True)
worker.start()
print("LOCAL_STORAGE_READY", flush=True)
sys.stdin.buffer.read(1)
server.shutdown()
worker.join()
server.server_close()
app.extensions["education"].close()
app.extensions["practice_store"].close()
app.extensions["assessment_store"].close()
app.extensions["assessment_lab_manager"].store.close()
`;

// No inherited deployment settings. The child's stdin is its only shutdown signal.
async function launch(database: string) {
  const system = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE|LOCALAPPDATA|LANG)$/i.test(key)));
  const child = spawn(process.env.FLASK_PYTHON || "python", ["-B", "-u", "-c", pythonServer], {
    cwd: appDir, windowsHide: true,
    env: {
      ...system, PYTHONUTF8: "1", TEAM_DATABASE_URL: "", KAKAO_PRACTICE_DB: ":memory:",
      PERSONAL_BETA: "1", TEAM_TEACHER_SECRET: testKey,
      ASSESSMENT_DATABASE: ":memory:", TEAM_EDUCATION_DB: database, TEAM_EDUCATION_RUNNER: "0",
    },
  });
  let diagnostics = "";
  child.stderr.on("data", data => { diagnostics = (diagnostics + data).slice(-1200); });
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      new Promise<void>(resolve => child.stdout.on("data", data => {
        if (String(data).includes("LOCAL_STORAGE_READY")) resolve();
      })),
      ended.then(code => { throw new Error("Flask exited before bind (" + code + ") " + diagnostics); }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Flask startup timed out " + diagnostics)), 15_000);
      }),
    ]);
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  return {
    pid: child.pid,
    async close() {
      if (!child.stdin.writableEnded) child.stdin.end();
      const code = await ended;
      if (code !== 0) throw new Error("Flask shutdown failed (" + code + ") " + diagnostics);
    },
  };
}

async function owner(context: BrowserContext) {
  return (await context.cookies()).find(cookie => cookie.name === "team_education_owner")?.value;
}

async function readable(notice: Locator) {
  await expect(notice).toBeVisible();
  await expect.poll(() => notice.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return rect.left >= -1 && rect.right <= window.innerWidth + 1 &&
      element.scrollWidth <= element.clientWidth + 1;
  })).toBe(true);
}

test("개인 실습 보관함은 재시작을 견디고 소유자와 새 저장소를 구분하며 HTML을 오프라인에서 연다", async ({
  page, context, browser, baseURL,
}, info) => {
  await access(join(appDir, "frontend", "dist", "index.html"));
  const database = info.outputPath("first.sqlite3");
  const report = info.outputPath("report.html");
  const title = "재시작 검증용 실습";
  const archive = page.getByRole("region", { name: "실습 저장소" });
  const row = archive.locator(".archive-item");
  const showPractices = archive.getByRole("button", { name: "저장된 실습", exact: true });
  const save = archive.getByRole("button", { name: "지금 저장" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let server = await launch(database);
  try {
    await page.goto("/advanced");
    await readable(archive.getByText("서버의 임시 기록"));
    await page.getByLabel("실습 난이도", { exact: true }).selectOption("1");
    await page.getByRole("button", { name: /예제 실습 시작/ }).click();
    await button("1. 거래 작성").click();
    await button("2. 전자서명").click();
    const submitted = page.waitForResponse(response => response.url().endsWith("/nodes/A/transactions"));
    await button("3. 검증·전파").click();
    const { lab }: { lab: LabSnapshot } = await (await submitted).json();
    const txId = lab.nodes.A.mempool[0].id;
    const id = lab.storage!.id;
    const path = "/api/education/practices/" + id;
    const firstOwner = await owner(context);
    expect(!!firstOwner).toBe(true);
    const saveNow = async () => {
      const saved = page.waitForResponse(path + "/save");
      await save.click();
      expect((await saved).ok()).toBe(true);
      await expect(archive).toContainText("✓ 저장됨");
    };
    await saveNow();
    await showPractices.click();
    await readable(archive.getByText("열람 전용"));
    await expect(archive).toContainText("이 파일로 실습을 복원할 수 없습니다");
    await row.getByRole("button", { name: "이름 변경" }).click();
    await row.getByLabel("실습 이름", { exact: true }).fill(title);
    await row.getByRole("button", { name: "이름 저장" }).click();
    await expect(row.locator("strong")).toHaveText(title);
    await row.getByRole("button", { name: "결과 보기" }).click();
    const preview = page.frameLocator('iframe[title="저장된 실습 결과"]');
    await expect(preview.locator("h1")).toHaveText(title);
    await readable(preview.getByText("열람 전용 HTML"));
    await expect(preview.locator("body")).toContainText(txId);

    const pid = server.pid;
    await server.close();
    server = await launch(database);
    expect(server.pid).not.toBe(pid);
    // The saved checkpoint still exists, but the old tab has no live server session.
    const interrupted = page.waitForResponse(path + "/save");
    await save.click();
    expect((await interrupted).status()).toBe(404);
    await expect(archive.getByRole("alert")).toContainText("이어 하기");
    expect((await page.waitForResponse(path + "/status")).ok()).toBe(true);
    await expect(archive).not.toContainText("✓ 저장됨", { timeout: 1_500 });
    const resumePractice = async () => {
      await showPractices.click();
      await expect(row.locator("strong")).toHaveText(title);
      expect((await owner(context)) === firstOwner).toBe(true);
      const resume = page.waitForResponse(path + "/resume");
      await row.getByRole("button", { name: "이어 하기" }).click();
      const { lab: restored }: { lab: LabSnapshot } = await (await resume).json();
      expect(restored.storage?.id).toBe(id);
      expect(restored.wallets[0].address).toBe(lab.wallets[0].address);
      await expect(save).toBeVisible();
      await expect(archive).toContainText("✓ 저장됨");
      await expect(archive.getByRole("alert")).toHaveCount(0);
      return restored;
    };
    expect((await resumePractice()).nodes.A.mempool[0].id).toBe(txId);
    await page.reload();
    const pending = await resumePractice();
    expect(pending.nodes.A.mempool[0].id).toBe(txId);

    // Complete the restored transaction in the UI and check the checkpoint on all three nodes.
    const nav = page.getByRole("navigation", { name: "실습 화면" });
    await nav.getByRole("button", { name: /채굴/ }).click();
    await page.getByText("한 채굴자의 계산 자세히 실험하기", { exact: true }).click();
    await button("연속 채굴 시작").click();
    await expect(page.getByText("✓ 채굴 성공 ·")).toBeVisible();
    await page.getByRole("button", { name: "노드 전파 확인" }).click();
    await page.getByRole("checkbox", { name: "메시지 자동 전달" }).check();
    await expect(page.getByRole("heading", { name: "전달 대기열 · 0", exact: true })).toBeVisible();
    await nav.getByRole("button", { name: /지갑·거래/ }).click();
    const snapshot = await page.request.get("/api/education/labs/" + pending.labId);
    const { lab: mined }: { lab: LabSnapshot } = await snapshot.json();
    const blockHash = mined.nodes.A.chain[1].hash;
    expect(blockHash).toMatch(/^[0-9a-f]{64}$/);
    const verifyBlock = async (state: LabSnapshot) => {
      expect(state.wallets.slice(0, 2).map(wallet => wallet.name)).toEqual(["Alice", "Bob"]);
      expect(state.queue).toHaveLength(0);
      for (const name of ["A", "B", "C"] as const) {
        const node = state.nodes[name];
        expect(node.id).toBe(name);
        expect(node.chainValidation.valid).toBe(true);
        expect(node.chain).toHaveLength(2);
        expect(node.chain[1].hash).toBe(blockHash);
        expect(node.chain[1].transactions.map(tx => tx.id)).toContain(txId);
        expect(node.mempool).toHaveLength(0);
        expect(node.balances[lab.wallets[0].address].confirmed).toBe(69);
        expect(node.balances[lab.wallets[1].address].confirmed).toBe(30);
        await page.getByLabel("관찰 노드", { exact: true }).selectOption(node.id);
        await expect(page.getByTestId("balance-0")).toHaveText("69코인");
        await expect(page.getByTestId("balance-1")).toHaveText("30코인");
      }
    };
    await verifyBlock(mined);
    await saveNow();
    const miningPid = server.pid;
    await server.close();
    server = await launch(database);
    expect(server.pid).not.toBe(miningPid);
    await page.reload();
    await verifyBlock(await resumePractice());
    await showPractices.click();
    const download = page.waitForEvent("download");
    await row.getByRole("button", { name: "HTML로 저장" }).click();
    await (await download).saveAs(report);
    const html = await readFile(report, "utf8");
    expect(html.includes(txId) && html.includes(blockHash)).toBe(true);
    const copyPath = info.outputPath("existing.btclab");
    const file = page.waitForEvent("download");
    await row.getByRole("button", { name: "실습 파일 저장" }).click();
    await (await file).saveAs(copyPath);
    const bytes = await readFile(copyPath);
    expect(bytes.subarray(0, 7).toString()).toBe("BTC-LAB");
    for (const plain of [title, txId, blockHash, id, "private_key", firstOwner!]) {
      expect(bytes.includes(plain)).toBe(false);
    }
    expect(/<(script|form)\b|private_?key|checkpoint|team_education_owner/i.test(html)).toBe(false);
    await button("목록 닫기").click();

    const other = await browser.newContext({ baseURL });
    try {
      const stranger = await other.newPage();
      await stranger.goto("/advanced");
      await stranger.getByRole("button", { name: "저장된 실습", exact: true }).click();
      await expect(stranger.locator(".practice-archive")).toContainText("이 브라우저에서 열 수 있는 기록이 없습니다");
      await expect(stranger.locator(".archive-item")).toHaveCount(0);
      const otherOwner = await owner(other);
      expect(!!otherOwner && otherOwner !== firstOwner).toBe(true);
      expect((await stranger.request.get(path + "/html")).status()).toBe(404);
      expect((await stranger.request.get(path + "/file")).status()).toBe(404);
      expect((await stranger.request.post(path + "/resume", { data: {}, headers: { Origin: baseURL! } })).status()).toBe(404);
    } finally {
      await other.close();
    }

    await server.close();
    server = await launch(info.outputPath("empty.sqlite3"));
    await expect(archive.getByText("저장 기록 확인 필요")).toBeVisible({ timeout: 18_000 });
    await readable(archive.getByRole("alert"));
    await expect(archive.getByRole("alert")).toContainText("현재 실습을 불러올 수 없습니다");
    await expect(archive).not.toContainText("✓ 저장됨");
    const failedSave = page.waitForResponse(path + "/save");
    await save.click();
    expect((await failedSave).status()).toBe(404);
    await expect(archive.getByRole("alert")).toContainText("저장된 실습");
    await showPractices.click();
    await expect(archive).toContainText("이 브라우저에서 열 수 있는 기록이 없습니다");
    await expect(row).toHaveCount(0);
    await button("저장 후 나가기 ↺").click();
    await expect(page.locator(".reset-banner")).toContainText("HTML");
    await button("나가기 확인").click();
    await expect(page.getByRole("button", { name: /예제 실습 시작/ })).toBeVisible();
    await showPractices.click();
    await readable(archive.getByText("내려받은 HTML"));
    await expect(archive).toContainText("쿠키가 바뀌었거나 서버 재시작·재배포");
    await expect(row).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 568 });
    const pick = async (path: string) => {
      const chooser = page.waitForEvent("filechooser");
      await button("실습 파일 불러오기").click();
      await (await chooser).setFiles(path);
    };
    await pick(report);
    await expect(archive.getByRole("alert")).toContainText("HTML");
    await button("취소").click();
    await pick(copyPath);
    await expect(archive).toContainText("기존 실습은 그대로");
    await button("새 기록으로 복원").click();
    await expect(row.locator("strong")).toHaveText("복원 · " + title);
    await expect(row).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    const response = page.waitForResponse(r => r.url().endsWith("/resume"));
    await row.getByRole("button", { name: "이어 하기" }).click();
    const recovered = (await (await response).json()).lab as LabSnapshot;
    expect(recovered.storage!.id).not.toBe(id);
    expect(recovered.labId).not.toBe(mined.labId);
    await verifyBlock(recovered);
    expect(errors).toEqual([]);

    await server.close();
    const offline = await context.newPage();
    await context.setOffline(true);
    await offline.goto(pathToFileURL(report).href);
    await expect(offline.locator("h1")).toHaveText(title);
    await readable(offline.getByText("열람 전용 HTML"));
    await expect(offline.locator("body")).toContainText("이 파일로 실습을 복원할 수 없습니다");
    await expect(offline.locator("body")).toContainText(txId);
    await expect(offline.locator("body")).toContainText(blockHash);
    await expect(offline.locator("script, form")).toHaveCount(0);
  } finally {
    await server.close();
  }
});
