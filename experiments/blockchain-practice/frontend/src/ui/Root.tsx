import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { App } from "./App";
import { serverConnection } from "../api/serverConnection";
import { ServerConnection } from "./ServerConnection";

function ModeUnavailable() {
  const [retry, setRetry] = useState<"idle" | "pending" | "failed">("idle");
  async function reopen() {
    if (retry === "pending") return;
    setRetry("pending");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      // A failed module import can survive a WebKit reload. Refresh just this
      // build's preloaded modules and failed styles before opening the page.
      const links = document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"],link[rel="stylesheet"]');
      const urls = [...links].filter(link => link.rel === "modulepreload" || !link.sheet)
        .map(link => new URL(link.href))
        .filter(url => url.origin === location.origin && url.pathname.startsWith("/education-assets/assets/"));
      await Promise.all(urls.map(async url => {
        const response = await fetch(url, { cache: "reload", signal: controller.signal });
        // A deployment can replace the requested bundle. Get the new index.
        if (response.status === 404 || response.status === 410) return;
        if (!response.ok) throw new Error("bundle unavailable");
        await response.arrayBuffer();
      }));
      location.reload();
    } catch {
      setRetry("failed");
    } finally {
      clearTimeout(timeout);
    }
  }
  return <section className="server-connection server-connection-initial" role="alert">
    <div className="server-connection-card">
      <strong>화면을 불러오지 못했습니다.</strong>
      <p>{retry === "failed" ? "연결이 아직 복구되지 않았습니다. 잠시 후 다시 시도해 주세요."
        : "인터넷 연결을 확인하고 다시 열어 주세요."}</p>
      <button type="button" disabled={retry === "pending"} onClick={() => void reopen()}>
        {retry === "pending" ? "연결 확인 중…" : "다시 열기"}
      </button>
    </div>
  </section>;
}

// Integrated practice needs neither the classroom session and QR generator,
// nor the nonce workers. Load those modules only on their own routes.
const ClassroomApp = lazy(() => import("./ClassroomApp")
  .then(m => ({ default: m.ClassroomApp })).catch(() => ({ default: ModeUnavailable })));
const HashcashApp = lazy(() => import("../hashcash/HashcashApp")
  .then(m => ({ default: m.HashcashApp })).catch(() => ({ default: ModeUnavailable })));
const NonceResearch = lazy(() => import("../hashcash/NonceResearch")
  .then(m => ({ default: m.NonceResearch })).catch(() => ({ default: ModeUnavailable })));

export function Root() {
  const hashcash = location.pathname.replace(/\/$/, "") === "/hashcash";
  const params = new URLSearchParams(location.search);
  const research = hashcash && params.get("view") === "research"
    && !params.has("assessment") && !params.has("assessmentRound");
  return <Suspense fallback={<p role="status">실습 화면을 불러오는 중입니다.</p>}>
    {research ? <NonceResearch /> : hashcash ? <HashcashApp /> : <EducationRoot />}
  </Suspense>;
}

function EducationRoot() {
  const connection = useSyncExternalStore(
    serverConnection.subscribe,
    serverConnection.getSnapshot,
    serverConnection.getSnapshot,
  );
  const config = connection.config;
  const mode = new URLSearchParams(location.search).get("classroom");
  return (
    <>
      <ServerConnection connection={connection} initial={!config} />
      {config && (
        <fieldset
          className="practice-controls"
          data-testid="practice-controls"
          disabled={connection.phase !== "ready"}
          aria-busy={connection.phase !== "ready"}
        >
          {mode || config.classroomOnly ? (
            <ClassroomApp
              mode={mode || "team"}
              publicUrl={config.publicUrl || ""}
              defaultTeamCode={config.defaultTeamCode || undefined}
            />
          ) : (
            <App connected={connection.phase === "ready"} personalFiles={config.personalFiles} />
          )}
        </fieldset>
      )}
    </>
  );
}
