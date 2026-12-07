/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-05：
 * 新增 WorkerUnavailableError 与 compileWatchfaceSmart（Worker 不可用时退回主线程编译）
 * 上游：vendor/VelaWatchFaceEditor/src/core/compiler/workerClient.ts；改动明细见 app-web/MODIFICATIONS.md。
 */

import {
  WatchfaceCompileError,
  type CompileInput,
  type CompileOptions,
  type CompileProgress,
  type CompileResult,
} from "./types";
import { compileWatchface } from "./index";

interface WorkerMessage {
  id: number;
  kind: "progress" | "result" | "error";
  progress?: CompileProgress;
  result?: CompileResult;
  error?: { message: string; diagnostics: WatchfaceCompileError["diagnostics"] };
}

let requestId = 0;

/**
 * 新增（HoroSmith 2026-12-05，dev.6）：创建编译 Worker。
 * 老 WebView / 模块 worker 被禁用 / 资源路径异常时 `new Worker` 会同步抛错，
 * 以前这会变成一个没人处理的异常；现在返回 null，由调用方退回主线程。
 */
function createCompileWorker(): Worker | null {
  try {
    return new Worker(new URL("./compiler.worker.ts", import.meta.url), { type: "module" });
  } catch (error) {
    console.warn("编译 Worker 创建失败：", error);
    return null;
  }
}

export function compileWatchfaceInWorker(
  input: CompileInput,
  options: CompileOptions,
  onProgress?: (progress: CompileProgress) => void,
  signal?: AbortSignal,
): Promise<CompileResult> {
  const worker = createCompileWorker();
  if (!worker) {
    return Promise.reject(new WorkerUnavailableError("当前环境不支持后台编译 Worker"));
  }
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      finish();
      reject(new DOMException("已取消构建", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    worker.onerror = (event) => {
      finish();
      reject(new WorkerUnavailableError(event.message || "编译 Worker 运行失败"));
    };
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      if (event.data.id !== id) return;
      if (event.data.kind === "progress" && event.data.progress) {
        onProgress?.(event.data.progress);
        return;
      }
      finish();
      if (event.data.kind === "result" && event.data.result) resolve(event.data.result);
      else reject(new WatchfaceCompileError(event.data.error?.message ?? "表盘编译失败", event.data.error?.diagnostics ?? []));
    };
    worker.postMessage({ id, input, options });
  });
}

/** Worker 本身不可用（不是编译报错）时抛出，用于和真实编译错误区分。 */
export class WorkerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkerUnavailableError";
  }
}

export interface SmartCompileOptions {
  /** Worker 不可用、退回主线程时回调一次，方便界面提示「已切换到兼容编译」。 */
  onFallback?: (reason: string) => void;
}

/**
 * 新增（HoroSmith 2026-12-05，dev.6）：优先用 Worker 编译，失败则退回主线程。
 * 这样「点了编译没反应」不会再因为 Worker 建不起来而无声失败。
 */
export async function compileWatchfaceSmart(
  input: CompileInput,
  options: CompileOptions,
  onProgress?: (progress: CompileProgress) => void,
  signal?: AbortSignal,
  smartOptions: SmartCompileOptions = {},
): Promise<CompileResult> {
  try {
    return await compileWatchfaceInWorker(input, options, onProgress, signal);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (error instanceof WatchfaceCompileError) throw error;
    const reason = error instanceof Error ? error.message : "后台编译不可用";
    smartOptions.onFallback?.(reason);
    return compileWatchface(input, options, onProgress);
  }
}
