import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./ui/Root";
import { initializeTheme } from "./theme";
import "./style.css";
import "./ui/integrated.css";
import "./ui/practiceCoach.css";

initializeTheme();

if (location.pathname === "/advanced" && !new URLSearchParams(location.search).get("classroom")) {
  document.title = "통합 실습 베타 · 블록체인 실습실";
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
