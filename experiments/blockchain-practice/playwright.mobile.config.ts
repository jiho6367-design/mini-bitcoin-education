import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// Opt in explicitly so desktop-only setups do not need a Playwright WebKit download.
export default defineConfig({
  ...base,
  testMatch: ["**/interactive_assessment_guide.spec.ts", "**/assessment_recovery.spec.ts", "**/assessment-review.spec.ts",
    "**/assessment_nonce_resume.spec.ts", "**/assessment-help.spec.ts", "**/assessment-stages.spec.ts"],
  projects: [
    {
      name: "iphone-webkit",
      use: { ...devices["iPhone 13"], browserName: "webkit" },
    },
  ],
});
