/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-04：
 * base 改为 "./"（WebView 从 assets/app 装载）；注入 __APP_VERSION__；测试 include 与 setupFiles 指向 app/
 * 合规修复（dev.14）：把 `app/core/about-manifest.json` 原样输出为 `dist/third-party.json`
 * —— 关于页清单只保留**一份数据源**（about.ts 也 import 它做兜底），不再维护 public/ 的第二份副本。
 * 上游：vendor/VelaWatchFaceEditor/src/vite.config.ts；改动明细见 app-web/MODIFICATIONS.md。
 */

import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import packageJson from "./package.json" with { type: "json" };

/** 关于页清单资产：`dist/third-party.json`（随 APK 打进 `assets/app/third-party.json`）。 */
const ABOUT_MANIFEST_PATH = new URL("./app/core/about-manifest.json", import.meta.url);

function aboutManifestAsset(): Plugin {
  return {
    name: "horosmith-about-manifest",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "third-party.json",
        source: readFileSync(ABOUT_MANIFEST_PATH, "utf8"),
      });
    },
  };
}

export default defineConfig({
  // 修改（2026-12-04）: Android WebView 从 assets/app/index.html 装载，必须用相对路径。
  base: "./",
  plugins: [react(), aboutManifestAsset()],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  server: {
    host: "127.0.0.1",
    port: 4173,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/")) {
            return "vendor-react";
          }
          if (id.includes("node_modules/lucide-react/")) {
            return "vendor-icons";
          }
          if (id.includes("node_modules/image-q/")) {
            return "vendor-imageq";
          }
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["app/testSetup.ts"],
    include: ["app/**/*.test.ts", "tests/**/*.test.ts"],
  },
});
