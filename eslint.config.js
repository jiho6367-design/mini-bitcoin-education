import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "**/.venv/**",
      "**/venv/**",
      "playwright-report/**",
      "test-results/**",
      "work/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["experiments/blockchain-practice/scripts/{benchmark_nonce,verify_nonce_hardware}.mjs"],
    languageOptions: {
      // These two Node scripts also execute callbacks inside the Playwright page.
      globals: {
        process: "readonly", console: "readonly", URL: "readonly", URLSearchParams: "readonly",
        window: "readonly", document: "readonly", navigator: "readonly", Worker: "readonly",
      },
    },
  },
  {
    files: ["experiments/blockchain-practice/static/**/*.js"],
    languageOptions: {
      globals: {
        window: "readonly",
        document: "readonly",
        navigator: "readonly",
        location: "readonly",
        history: "readonly",
        structuredClone: "readonly",
        localStorage: "readonly",
        sessionStorage: "readonly",
        CSS: "readonly",
        IntersectionObserver: "readonly",
        innerWidth: "readonly",
        innerHeight: "readonly",
        fetch: "readonly",
        console: "readonly",
        performance: "readonly",
        crypto: "readonly",
        Node: "readonly",
        NodeFilter: "readonly",
        Element: "readonly",
        HTMLElement: "readonly",
        HTMLDialogElement: "readonly",
        AbortController: "readonly",
        CustomEvent: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        Blob: "readonly",
        TextEncoder: "readonly",
        TextDecoder: "readonly",
        matchMedia: "readonly",
        Intl: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        requestAnimationFrame: "readonly",
        cancelAnimationFrame: "readonly",
        confirm: "readonly",
      },
    },
  },
);
