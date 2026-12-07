/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-10：
 * 启动时安装键盘视口监听 installViewportInsets（--keyboard-inset）
 * 合规修复（dev.14）：移除 `misans` 三个 CSS 导入 —— MiSans 字体协议不可转让/可撤销且禁止再分发字体，
 * 与 GPL-3.0 §7 不应叠加；预览统一改用随包的 Noto Sans（OFL-1.1，无 Reserved Font Name）。
 * 上游：vendor/VelaWatchFaceEditor/src/main.tsx；改动明细见 app-web/MODIFICATIONS.md。
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/noto-sans/index.css";
import { App } from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { installGlobalErrorReporting } from "./core/globalErrors";
import { installViewportInsets } from "./core/viewport";
import "./styles.css";

installGlobalErrorReporting();
installViewportInsets();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
