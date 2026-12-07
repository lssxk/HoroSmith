/**
 * 新增文件（HoroSmith 2026-12-05，dev.6）：把未捕获异常变成可见提示。
 * Android 宿主的 toast 走原生 Toast，用户一定能看到；
 * 浏览器里退化为 console（见 hostBridge.toast）。
 */
import { toast } from "./fs/hostBridge";

let installed = false;

export function installGlobalErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  window.addEventListener("error", (event) => {
    const message = event.error instanceof Error ? event.error.message : event.message;
    if (!message) return;
    console.error("[global-error]", message, event.error);
    toast(`运行出错：${message}`);
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const message = reason instanceof Error ? reason.message : String(reason ?? "未知错误");
    console.error("[unhandled-rejection]", reason);
    toast(`操作失败：${message}`);
  });
}
