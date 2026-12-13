import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { AnySnapshot } from "../api/types";
import { RequestTimeoutError, withRequestTimeout } from "../api/transport";
import { ApiError } from "../api/client";
import { PREPARING_MESSAGE, serverConnection, serverUnavailableMessage } from "../api/serverConnection";
import { useConnectionMessage } from "./ServerConnection";
import type { Credential } from "./useClassroom";
import { Panel } from "./shared";
import { archiveSearchParams, type ArchiveFilters } from "./archiveSearch";
import { uiText } from "../copy";

const missingPractice = "현재 실습을 불러올 수 없습니다. ‘저장된 실습’을 다시 열어 기록이 있으면 ‘이어 하기’를 선택하세요. 서버의 임시 기록이 사라졌거나 브라우저 쿠키가 바뀌면 이전 실습이 보이지 않을 수 있습니다.";

function practiceNotFound(error: unknown) {
  return error instanceof ApiError && error.status === 404 && error.code === "PRACTICE_NOT_FOUND";
}

export interface StorageStatus {
  id: string;
  savedAt: string | null;
  error: string;
}
export interface ArchiveControls {
  dismiss: () => boolean;
}
interface Practice {
  summary?: { height: number; transactionCount: number; walletCount: number; phase: string };
  id: string;
  title: string;
  created: string;
  updated: string;
}

export async function archiveRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
  token = "",
  onNetworkError = serverConnection.reportUnavailable,
): Promise<T> {
  const mutation = method !== "GET";
  const binary = body instanceof Blob;
  try { return await withRequestTimeout(
    async (signal) => {
      let response: Response;
      try {
        response = await fetch(path, {
          signal,
          method,
          headers: {
            "Content-Type": binary ? "application/octet-stream" : "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: binary ? body : body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        // withRequestTimeout reports its own timeout below.
        if (!signal.aborted) onNetworkError();
        throw new ApiError(0, "BACKEND_UNREACHABLE", serverUnavailableMessage(mutation));
      }
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        if ([408, 502, 503, 504].includes(response.status)) {
          serverConnection.reportUnavailable();
          throw new ApiError(response.status, data?.error?.code || "BACKEND_UNREACHABLE",
            data?.error?.message ? `${data.error.message} ${PREPARING_MESSAGE}` : serverUnavailableMessage(mutation));
        }
        throw new ApiError(response.status, data?.error?.code || "ARCHIVE_FAILED",
          data?.error?.message || "저장소 요청을 처리하지 못했습니다");
      }
      if (response.status === 204) return undefined as T;
      if (method === "GET" && path.endsWith("/file") &&
          response.headers.get("content-type")?.split(";")[0] === "application/octet-stream")
        return await response.blob() as T;
      // Only the explicit HTML export accepts HTML; a host's loading page is not an archive response.
      if (method === "GET" && path.endsWith("/html") && response.headers.get("content-type")?.includes("text/html"))
        return await response.text() as T;
      const data: unknown = await response.json().catch(() => null);
      if (data === null) {
        serverConnection.reportUnavailable();
        throw new ApiError(response.status, "BACKEND_UNREACHABLE", serverUnavailableMessage(mutation));
      }
      return data as T;
    },
    { mutation },
  ); } catch (error) {
    if (error instanceof RequestTimeoutError) serverConnection.reportUnavailable();
    throw error;
  }
}

function downloadFile(contents: Blob, name: string) {
  const url = URL.createObjectURL(contents);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function PracticeArchive({
  controls,
  classroom = false,
  personalFiles = false,
  initialArchive = false,
  token = "",
  name = "교사",
  storage,
  onResume,
  onOpenChange,
}: {
  controls?: Ref<ArchiveControls>;
  classroom?: boolean;
  personalFiles?: boolean;
  initialArchive?: boolean;
  token?: string;
  name?: string;
  storage?: StorageStatus;
  onResume: (value: { lab: AnySnapshot } | Credential) => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const base = classroom ? "/api/education/classroom/practices" : "/api/education/practices";
  const [items, setItems] = useState<Practice[] | null>(null);
  const [opening, setOpening] = useState(initialArchive);
  const requested = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const shell = useRef<HTMLElement>(null);
  const open = items !== null;
  const portable = personalFiles && !classroom;
  const fileInput = useRef<HTMLInputElement>(null);
  const fileNotice = useRef<HTMLParagraphElement>(null);
  const [candidate, setCandidate] = useState<File | null>(null);
  const [restored, setRestored] = useState<{id: string; title: string} | null>(null);
  const [fileError, setFileError] = useState("");
  useLayoutEffect(() => {
    if (restored || fileError) fileNotice.current?.scrollIntoView({ block: "nearest" });
  }, [restored, fileError]);
  useLayoutEffect(() => { onOpenChange?.(open || opening); }, [onOpenChange, open, opening]);
  useLayoutEffect(() => {
    if (!open || classroom) return;
    // Removing the guide changes the width of the top bar. Wait for that
    // layout before positioning the archive and its keyboard close control.
    const frame = requestAnimationFrame(() => {
      const pane = shell.current?.closest(".integrated-app");
      if (pane && pane.clientHeight >= 760) pane.scrollTo({ top: 0, behavior: "instant" });
      else shell.current?.scrollIntoView({ block: "start", behavior: "instant" });
      close.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, classroom]);
  const [query, setQuery] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [applied, setApplied] = useState<ArchiveFilters>({ q: "", date: "" });
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const pageSize = 20;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<StorageStatus | undefined>(storage);
  const [checkingId, setCheckingId] = useState("");
  // /status may describe an older checkpoint even after /save loses its live session.
  const [interruptedSave, setInterruptedSave] = useState("");
  useEffect(() => {
    if (!storage?.id) return;
    let active = true;
    let updating = false;
    let consecutiveFailures = 0;
    // During navigation WebKit cancels the last background read before
    // pagehide. Starting a new request on that old document fails again.
    // Let the next scheduled read confirm a transport failure. Explicit
    // saves, offline events, timeouts and HTTP errors still act immediately.
    function statusDisconnected() {
      if (!active || document.hidden) return;
      setCheckingId(storage!.id);
      if (++consecutiveFailures >= 2) serverConnection.reportUnavailable();
    }
    async function update() {
      if (updating || document.hidden || serverConnection.getSnapshot().phase !== "ready") return;
      updating = true;
      try {
        const next = await archiveRequest<StorageStatus>(
          `${base}/${storage!.id}/status`,
          "GET",
          undefined,
          token,
          portable ? statusDisconnected : undefined,
        );
        if (!active) return;
        consecutiveFailures = 0;
        setCheckingId("");
        setStatus(previous =>
          previous?.id === next.id && previous.savedAt === next.savedAt && previous.error === next.error ? previous : next);
      } catch (e) {
        // A fresh server may have no record of the currently open personal lab.
        // A temporary network error alone is not evidence that the record is gone.
        if (active && !classroom && practiceNotFound(e)) {
          setCheckingId("");
          setStatus({ id: storage!.id, savedAt: null, error: missingPractice });
        }
      } finally {
        updating = false;
      }
    }
    let timer: ReturnType<typeof setInterval> | undefined;
    function watch() {
      clearInterval(timer);
      consecutiveFailures = 0;
      if (document.hidden) return;
      void update();
      timer = setInterval(() => void update(), 2000);
    }
    watch();
    document.addEventListener("visibilitychange", watch);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", watch);
      clearInterval(timer);
    };
  }, [storage?.id, base, token, classroom, portable]);
  const current = storage && interruptedSave === storage.id
    ? { id: storage.id, savedAt: null, error: missingPractice }
    : status?.id === storage?.id ? status : storage;
  const [view, setView] = useState<{id: string; html: string} | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (view) preview.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [view]);
  const [editing, setEditing] = useState("");
  const [title, setTitle] = useState("");
  const [deleting, setDeleting] = useState("");
  const connectionError = useConnectionMessage(error || current?.error || "");
  async function run(action: () => Promise<void>, savingId?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setFileError("");
    setRestored(null);
    try {
      await action();
    } catch (e) {
      if (!classroom && practiceNotFound(e)) {
        if (savingId) setInterruptedSave(savingId);
        else setError(missingPractice);
      } else {
        setError(e instanceof Error ? e.message : "저장소 연결 실패");
      }
    } finally {
      setBusy(false);
    }
  }
  async function refresh(nextOffset = offset, filters = applied) {
    const readPage = (pageOffset: number) =>
      archiveRequest<{ practices: Practice[]; total: number }>(
        `${base}?${archiveSearchParams(filters, pageOffset, pageSize)}`,
        "GET",
        undefined,
        token,
      );
    let data = await readPage(nextOffset);
    // Deleting the final item on a page must not leave a false empty archive.
    if (data.total > 0 && nextOffset >= data.total) {
      nextOffset = Math.floor((data.total - 1) / pageSize) * pageSize;
      data = await readPage(nextOffset);
    }
    setItems(data.practices);
    setEditing("");
    setDeleting("");
    setView(null);
    setOffset(nextOffset);
    setTotal(data.total ?? data.practices.length);
    setApplied(filters);
  }
  useEffect(() => {
    // The bookmark only requests the browser's own list, never a particular
    // record. A reload or a second tab must not retire a live session.
    if (!opening || requested.current) return;
    requested.current = true;
    void run(() => refresh(0)).finally(() => setOpening(false));
  }, [opening]);
  function closeArchive() {
    setItems(null);
    setCandidate(null);
    setRestored(null);
    setFileError("");
    setEditing("");
    setDeleting("");
    setView(null);
    setError("");
    setQuery("");
    setSelectedDate("");
    setApplied({ q: "", date: "" });
    if (initialArchive) {
      const url = new URL(window.location.href);
      url.searchParams.delete("archive");
      window.history.replaceState(window.history.state, "", url);
    }
  }
  useImperativeHandle(controls, () => ({
    dismiss() {
      if (opening || (open && busy)) return false;
      if (open) closeArchive();
      return true;
    },
  }));
  function returnToPractice() {
    closeArchive();
    trigger.current?.focus({ preventScroll: true });
    trigger.current?.scrollIntoView({ block: "nearest" });
  }
  async function restoreFile(file: File) {
    try {
      const result = await archiveRequest<{id: string; title: string}>(base + "/import", "POST", file);
      setCandidate(null);
      setQuery("");
      setSelectedDate("");
      setRestored(result);
    } catch (e) {
      setFileError(e instanceof Error ? e.message : "실습 파일을 열지 못했습니다.");
      return;
    }
    await refresh(0, { q: "", date: "" });
  }
  const filtered = !!(applied.q.trim() || applied.date);
  const search = <>
    <form className="archive-search" onSubmit={event => {
      event.preventDefault();
      void run(() => refresh(0, { q: query, date: selectedDate }));
    }}>
      <label>실습 이름 검색<input aria-label="저장 기록 검색" type="search" disabled={busy}
        value={query} onChange={event => setQuery(event.target.value)} placeholder="실습 이름" /></label>
      <label>저장 날짜<input aria-label="저장 날짜 검색" type="date" value={selectedDate} disabled={busy} onChange={event => {
        const value = event.target.value;
        setSelectedDate(value);
        void run(() => refresh(0, { q: query, date: value }));
      }} /></label>
      <button disabled={busy}>검색</button>
    </form>
    <p className="muted">저장 날짜와 시각은 이 브라우저의 현지 시간 기준입니다.</p>
  </>;
  const date = (value: string) => new Date(value).toLocaleString("ko-KR");
  return (
    <section ref={shell} className="practice-archive" aria-label="실습 저장소"
      onKeyDown={event => {
        if (classroom || busy || !open || event.key !== "Escape" || event.defaultPrevented) return;
        if (event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        if (candidate) { setCandidate(null); setFileError(""); }
        else if (editing) setEditing("");
        else if (deleting) setDeleting("");
        else if (view) setView(null);
        else returnToPractice();
      }}>
      <div className="button-row">
        {storage && (
          <span role="status">
            {current?.error === missingPractice
              ? "저장 기록 확인 필요"
              : current?.error
              ? "⚠ 저장되지 않음 · 실행 일시정지"
              : checkingId === storage.id
              ? "저장 상태 다시 확인 중"
              : current?.savedAt
                ? `✓ 저장됨 · ${date(current!.savedAt!)}`
                : "첫 저장 대기"}
          </span>
        )}
        <button
          ref={trigger}
          aria-expanded={open}
          className="secondary"
          disabled={busy}
          onClick={() => void run(() => refresh(0))}
        >
          저장된 {classroom ? "수업" : "실습"}
        </button>
        {!classroom && !storage && (
          <span className="storage-note">서버의 임시 기록은 사라질 수 있습니다. {portable ? "이어 하려면 실습 파일을 저장하세요." : "중요한 결과는 HTML로 저장하세요."}</span>
        )}
        {storage && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await archiveRequest<{ savedAt: string }>(
                  `${base}/${storage.id}/save`,
                  "POST",
                  {},
                  token,
                );
                setInterruptedSave("");
                setCheckingId("");
                setStatus({
                  id: storage.id,
                  savedAt: result.savedAt,
                  error: "",
                });
              }, storage.id)
            }
          >
            지금 저장
          </button>
        )}
      </div>
      {opening && <p role="status">이 브라우저의 저장된 실습을 확인하고 있습니다.</p>}
      {(error || current?.error) && (
        <p role="alert">{uiText(connectionError)}</p>
      )}
      {items && (
        <Panel title={classroom ? "저장된 수업" : "저장된 실습"}>
          {classroom ? (
            <p>실습 기록은 서버에 자동 저장됩니다 이어 하기는 멈춘 상태로 열립니다 HTML은 결과 확인용 파일입니다</p>
          ) : (
            <p>이 브라우저에서 저장한 임시 기록입니다. HTML은 열람 전용입니다. 이 파일로 실습을 복원할 수 없습니다.</p>
          )}
          <button
            ref={close}
            className="text-button"
            disabled={busy}
            onClick={returnToPractice}
          >
            목록 닫기
          </button>
          {portable && (
            <div className="personal-files" role="group" aria-label="실습 파일로 이어 하기">
              <strong>실습 파일로 이어 하기</strong>
              <p>아래 기록에서 ‘실습 파일 저장’을 누르면 다른 기기에서도 이어갈 수 있습니다.
                파일을 가진 사람은 누구나 사본을 열 수 있으니 본인만 보관하세요.</p>
              <details>
                <summary>파일에 저장되는 범위</summary>
                <p>이 개인판의 모의 지갑과 키, 노드별 장부, 대기 거래, 채굴 상태를 담습니다.
                  작성 중인 입력과 전체 활동 기록은 포함하지 않습니다. 서버 키가 바뀌면 복원할 수 없습니다.</p>
              </details>
              <input hidden type="file" ref={fileInput} accept=".btclab" aria-label="실습 파일 선택"
                onChange={event => {
                  const chosen = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (!chosen) return;
                  setRestored(null);
                  setFileError("");
                  setError("");
                  setCandidate(chosen);
                }} />
              {!candidate ? <button type="button" className="secondary" disabled={busy}
                onClick={() => fileInput.current?.click()}>실습 파일 불러오기</button> : (
                <>
                  <p>{candidate.name}</p>
                  {!/\.btclab$/i.test(candidate.name) || !candidate.size || candidate.size > 1024 * 1024
                    ? <p role="alert" className="bad-text">1MB 이하의 .btclab 파일을 선택하세요. HTML은 브라우저에서 열어 보세요.</p>
                    : <>
                      <p>이 파일을 개인판 서버로 보내 새 기록을 만듭니다. 기존 실습은 그대로 유지합니다.</p>
                      <button type="button" disabled={busy} onClick={() => void run(() => restoreFile(candidate))}>새 기록으로 복원</button>
                    </>}
                  <button type="button" className="text-button" disabled={busy} onClick={() => { setCandidate(null); setFileError(""); }}>취소</button>
                </>
              )}
              {fileError && <p ref={fileNotice} role="alert" className="bad-text">{fileError}</p>}
              {restored && <p ref={fileNotice} role="status" className="good-text">‘{restored.title}’ 저장 완료. 아래 목록의 ‘이어 하기’를 누르세요.</p>}
            </div>
          )}
          {portable ? <details className="archive-filters">
            <summary>이름·날짜로 찾기{filtered && " · 검색 중"}</summary>{search}
          </details> : search}
          <div className="button-row">
            <p role="status">{portable && !filtered ? "저장 기록" : "검색 결과"} {total}개{(!portable || total > pageSize) && ` · ${offset + (items.length ? 1 : 0)}–${offset + items.length}번째`}</p>
            {filtered && <button className="text-button" type="button" disabled={busy} onClick={() => {
              setQuery("");
              setSelectedDate("");
              void run(() => refresh(0, { q: "", date: "" }));
            }}>전체 기록 보기</button>}
          </div>
          {!items.length && (
            <p>{applied.q.trim() || applied.date ? "검색한 이름이나 날짜에 맞는 기록이 없습니다"
              : classroom ? "아직 저장된 기록이 없습니다 새 실습을 시작해 보세요"
              : "이 브라우저에서 열 수 있는 기록이 없습니다. 이전 기록이 보이지 않으면 실습했던 브라우저와 주소가 맞는지 확인하세요. 쿠키가 바뀌었거나 서버 재시작·재배포로 임시 기록이 사라졌을 수 있습니다. 내려받은 HTML이 있다면 파일을 열어 결과를 확인하세요."}</p>
          )}
          {(!portable || total > pageSize) && <div className="archive-pagination">
            <button disabled={busy || offset === 0} onClick={() => void run(() => refresh(Math.max(0, offset - pageSize)))}>이전 기록</button>
            <button disabled={busy || offset + items.length >= total} onClick={() => void run(() => refresh(offset + pageSize))}>다음 기록</button>
          </div>}
          {items.map((item) => (
            <article className="archive-item" key={item.id} data-restored={restored?.id === item.id || undefined}>
              <strong>{item.title}</strong>
              <small>저장 {date(item.updated)}</small>
              {item.summary && <p className="archive-progress">{item.summary.phase === "setup" ? "지갑 준비 중" : "진행한 실습"} · 블록 높이 {item.summary.height} · 일반 거래 {item.summary.transactionCount}개 · 지갑 {item.summary.walletCount}개</p>}
              <div className="button-row">
                <button
                  className={portable ? "secondary" : undefined}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const html = await archiveRequest<string>(`${base}/${item.id}/html`, "GET", undefined, token);
                      setView({ id: item.id, html });
                    })
                  }
                >
                  결과 보기
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const result = await archiveRequest<
                        { lab: AnySnapshot } | Credential
                      >(`${base}/${item.id}/resume`, "POST", { name }, token);
                      if (!classroom && "lab" in result) {
                        setInterruptedSave("");
                        setStatus(result.lab.storage);
                      }
                      onResume(result);
                      closeArchive();
                    })
                  }
                >
                  이어 하기
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const html = await archiveRequest<string>(
                        `${base}/${item.id}/html`,
                        "GET",
                        undefined,
                        token,
                      );
                      downloadFile(new Blob([html], { type: "text/html;charset=utf-8" }), `실습-${item.id}.html`);
                    })
                  }
                >
                  HTML로 저장
                </button>
                {portable && <button type="button" className="secondary" disabled={busy}
                  onClick={() => void run(async () => {
                    const blob = await archiveRequest<Blob>(base + "/" + item.id + "/file");
                    downloadFile(blob, "실습-" + item.updated.slice(0, 10) + "-" + item.id.slice(0, 8) + ".btclab");
                  })}>실습 파일 저장</button>}
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    setDeleting("");
                    setEditing(item.id);
                    setTitle(item.title);
                  }}
                >
                  이름 변경
                </button>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => { setEditing(""); setDeleting(item.id); }}
                >
                  기록 삭제
                </button>
              </div>
              {view?.id === item.id && (
                <div ref={preview} className="archive-inspection">
                  <button type="button" className="secondary" onClick={() => setView(null)}>결과 닫기</button>
                  <iframe className="archive-preview" title="저장된 실습 결과" sandbox="" srcDoc={view.html} />
                </div>
              )}
              {editing === item.id && (
                <form
                  className="button-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      await archiveRequest(
                        `${base}/${item.id}/rename`,
                        "POST",
                        { title },
                        token,
                      );
                      setEditing("");
                      await refresh();
                    });
                  }}
                >
                  <label>
                    실습 이름{" "}
                    <input
                      required
                      maxLength={100}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <button disabled={busy}>이름 저장</button>
                  <button type="button" onClick={() => setEditing("")}>
                    취소
                  </button>
                </form>
              )}
              {deleting === item.id && (
                <div role="group" aria-label="기록 삭제 확인">
                  <p>
                    {portable ? "이 기록과 활동 내역은 삭제한 뒤 되돌릴 수 없습니다. 이어 하려면 먼저 실습 파일을 저장하세요."
                      : "이 실습의 저장 상태와 활동 기록을 삭제합니다. 되돌리려면 DB 백업이 필요합니다."}
                  </p>
                  <div className="button-row">
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await archiveRequest(
                            `${base}/${item.id}`,
                            "DELETE",
                            undefined,
                            token,
                          );
                          setDeleting("");
                          await refresh();
                        })
                      }
                    >
                      삭제 확인
                    </button>
                    <button onClick={() => setDeleting("")}>취소</button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </Panel>
      )}
    </section>
  );
}
