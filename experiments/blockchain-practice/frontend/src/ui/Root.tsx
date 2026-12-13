import { useSyncExternalStore } from "react";
import { App } from "./App";
import { ClassroomApp } from "./ClassroomApp";
import { serverConnection } from "../api/serverConnection";
import { ServerConnection } from "./ServerConnection";
import { HashcashApp } from "../hashcash/HashcashApp";

export function Root() {
  if (location.pathname.replace(/\/$/, "") === "/hashcash") {
    return <HashcashApp />;
  }
  return <EducationRoot />;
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
            <App connected={connection.phase === "ready"} />
          )}
        </fieldset>
      )}
    </>
  );
}
