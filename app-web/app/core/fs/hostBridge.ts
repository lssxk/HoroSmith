/**
 * 宿主桥客户端（JS 侧）
 *
 * 新增文件（非上游）：HoroSmith 2026-12-04。
 * 协议见 docs/android-host.md §4：单行 JSON，二进制一律 base64。
 * 浏览器（npm run dev）下没有宿主，走回退实现：目录 = <input webkitdirectory>，单文件导出 = 下载。
 *
 * 修复（HoroSmith 2026-12-09，dev.11）：**双通道 + 无桥兜底**。
 *
 * 真机反馈「保存到下载目录提示原生桥未连接」「点选择位置保存不弹系统选择器」——
 * 说明 WebMessagePort 在这台机器上压根没把端口送到页面（vivo 定制内核/投递时机都可能）。
 * 现在按优先级用三条路，任一条活着导出就能成：
 *   1. WebMessagePort（原路，消息多时最省内存）；
 *   2. `addJavascriptInterface` 注入的 `window.VelaNative.call(json)`（同步入、回包走
 *      `window.__horosmithBridgeReceive(json)`，所有 WebView 都支持）；
 *   3. 两条都没有时（宿主没建桥），Android WebView 里用 `data:` 链接触发宿主
 *      DownloadListener 直接存进「下载/制作表盘导出/」，浏览器里则等价于普通下载。
 */

interface BridgeResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: { code?: string; message?: string };
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Android 侧 `addJavascriptInterface(..., "VelaNative")` 注入的同步通道。 */
interface NativeHostBridge {
  call?: (json: string) => void;
  ping?: () => string;
}

export type HostChannel = "port" | "native" | "none";

const pending = new Map<number, Pending>();
let port: MessagePort | null = null;
let sequence = 0;
let initPromise: Promise<boolean> | null = null;

export interface DeviceFileEntry {
  path: string;
  bytes: Uint8Array;
  mtime?: number;
}

export interface DeviceDirectory {
  name: string;
  files: DeviceFileEntry[];
}

export class HostBridgeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "HostBridgeError";
    this.code = code;
  }
}

/** 两个通道的回包都从这里进；按 id 去重，先到的处理，后到的丢弃。 */
function dispatchResponse(raw: unknown): void {
  let data: BridgeResponse;
  try {
    data = (typeof raw === "string" ? JSON.parse(raw) : raw) as BridgeResponse;
  } catch {
    return;
  }
  if (!data || typeof data.id !== "number") return;
  const entry = pending.get(data.id);
  if (!entry) return;
  pending.delete(data.id);
  clearTimeout(entry.timer);
  if (data.ok) entry.resolve(data.result);
  else entry.reject(new HostBridgeError(data.error?.code ?? "E_IO", data.error?.message ?? "宿主调用失败"));
}

function handleResponse(event: MessageEvent): void {
  dispatchResponse(event.data);
}

function nativeHost(): NativeHostBridge | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { VelaNative?: NativeHostBridge }).VelaNative;
  return candidate && typeof candidate.call === "function" ? candidate : null;
}

/** 当前可用的宿主通道；编译面板会把它显示出来，方便真机排查。 */
export function hostBridgeChannel(): HostChannel {
  if (port) return "port";
  return nativeHost() ? "native" : "none";
}

export function isHostBridgeReady(): boolean {
  return hostBridgeChannel() !== "none";
}

/**
 * 是否运行在 Android WebView 宿主里。
 * 用来区分「原生桥还没连上」和「浏览器调试模式（没有宿主、导出走 Blob 下载）」：
 * 前者应该报错并让用户重启；后者继续走浏览器回退，不能误报。
 * WebView 的 UA 形如 `…; wv) AppleWebKit/… Chrome/…`，手机 Chrome 不含 `; wv`。
 */
export function isAndroidWebView(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return ua.includes("; wv");
}

/**
 * 尽早挂上监听器：宿主在 onPageFinished 投递 MessagePort，可能早于 React 首帧，
 * 因此在模块加载时就监听；initHostBridge 只等待「拿到端口 / 判定没有宿主」。
 */
let resolveBridgeReady: ((value: boolean) => void) | null = null;
const bridgeReady = new Promise<boolean>((resolve) => {
  resolveBridgeReady = resolve;
  if (typeof window === "undefined") {
    resolve(false);
    return;
  }
  // JS 接口通道的回包入口：宿主用 evaluateJavascript 调这个函数。
  (window as unknown as { __horosmithBridgeReceive?: (json: string) => void }).__horosmithBridgeReceive =
    dispatchResponse;
  window.addEventListener("message", (event: MessageEvent) => {
    const payload = event.data as { __horosmith_bridge__?: number } | undefined;
    if (!payload || payload.__horosmith_bridge__ !== 1 || !event.ports || event.ports.length === 0) return;
    const next = event.ports[0]!;
    const previous = port;
    port = next;
    next.onmessage = handleResponse;
    next.start?.();
    if (previous && previous !== next) {
      // 修复（dev.10）：宿主页面重载后会投递新端口，这里改用最新的一条。
      // 旧实现遇到第二个端口直接 return，重载后所有桥调用都会超时。
      try {
        previous.onmessage = null;
        previous.close?.();
      } catch {
        /* ignore */
      }
    }
    resolveBridgeReady?.(true);
    resolveBridgeReady = null;
  });
});

export function initHostBridge(timeoutMs = 2500): Promise<boolean> {
  // JS 接口是同步注入的，页面一加载就可用，不必等端口。
  if (isHostBridgeReady()) return Promise.resolve(true);
  if (initPromise) return initPromise;
  initPromise = Promise.race([
    bridgeReady,
    new Promise<boolean>((resolve) => setTimeout(() => resolve(isHostBridgeReady()), timeoutMs)),
  ]).then((ready) => {
    if (!ready && !isHostBridgeReady()) initPromise = null; // 允许下一轮重试
    return ready;
  });
  return initPromise;
}

export function callHost<T>(method: string, params: Record<string, unknown> = {}, timeoutMs = 30000): Promise<T> {
  const channel = port;
  const native = channel ? null : nativeHost();
  if (!channel && !native) return Promise.reject(new HostBridgeError("E_NO_BRIDGE", "当前不在 Android 宿主内"));
  const id = ++sequence;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new HostBridgeError("E_TIMEOUT", `宿主调用超时：${method}`));
    }, timeoutMs);
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
    try {
      const message = JSON.stringify({ id, method, params });
      if (channel) channel.postMessage(message);
      else native!.call!(message);
    } catch (error) {
      pending.delete(id);
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export function toast(text: string): void {
  if (isHostBridgeReady()) {
    void callHost("ui.toast", { text }).catch(() => undefined);
    return;
  }
  console.info("[toast]", text);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

interface HostListEntry {
  name: string;
  uri: string;
  isDir: boolean;
  size: number;
}

/** 递归读取 SAF 目录树。路径不含根目录名，直接对应工程相对路径。 */
async function readHostTree(rootUri: string, prefix = "", out: DeviceFileEntry[] = []): Promise<DeviceFileEntry[]> {
  const entries = await callHost<HostListEntry[]>("fs.list", { uri: rootUri });
  for (const entry of entries) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDir) {
      await readHostTree(entry.uri, path, out);
      continue;
    }
    const result = await callHost<{ bytes: string }>("fs.readBytes", { uri: entry.uri });
    out.push({ path, bytes: base64ToBytes(result.bytes) });
  }
  return out;
}

/** Android：用户选一个工程目录 → 全部文件内容。浏览器：webkitdirectory 或返回 null。 */
export async function pickDirectoryFromDevice(browserFallback = true): Promise<DeviceDirectory | null> {
  if (isHostBridgeReady()) {
    const picked = await callHost<{ uri: string; name: string }>("fs.pickDirectory", { mode: "read" });
    const files = await readHostTree(picked.uri);
    return { name: picked.name, files };
  }
  if (!browserFallback) return null;
  return pickDirectoryWithInput();
}

function pickDirectoryWithInput(): Promise<DeviceDirectory | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("webkitdirectory", "");
    input.setAttribute("directory", "");
    input.style.display = "none";
    document.body.appendChild(input);
    input.onchange = async () => {
      const list = Array.from(input.files ?? []);
      input.remove();
      if (list.length === 0) {
        resolve(null);
        return;
      }
      const files: DeviceFileEntry[] = [];
      for (const file of list) {
        const relative = (file as unknown as { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const parts = relative.replaceAll("\\", "/").split("/").filter(Boolean);
        if (parts.length > 1) parts.shift();
        files.push({ path: parts.join("/"), bytes: new Uint8Array(await file.arrayBuffer()), mtime: file.lastModified });
      }
      resolve({ name: "所选工程目录", files });
    };
    input.click();
  });
}

export interface PickedDeviceFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

/**
 * Android：系统文档/相册选择器选文件（多选，返回字节）。
 * 浏览器回退：<input type=file multiple>。
 * 用户取消时返回 null（不抛错，调用方不提示）。
 */
export async function pickFilesFromDevice(options: { mime?: string; multiple?: boolean; accept?: string } = {}): Promise<PickedDeviceFile[] | null> {
  if (isHostBridgeReady()) {
    try {
      const list = await callHost<Array<{ name: string; mime: string; bytes: string }>>("fs.pickFiles", {
        mime: options.mime ?? "image/*",
        multiple: options.multiple ?? true,
      }, 120000);
      if (!list || list.length === 0) return null;
      return list.map((entry) => ({
        name: entry.name || "image.png",
        mime: entry.mime || "application/octet-stream",
        bytes: base64ToBytes(entry.bytes),
      }));
    } catch (error) {
      if (error instanceof HostBridgeError && error.code === "E_CANCELLED") return null;
      throw error;
    }
  }
  const files = await pickFilesWithBrowserAccept(options);
  if (files.length === 0) return null;
  const picked: PickedDeviceFile[] = [];
  for (const file of files) {
    picked.push({ name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  return picked;
}

function pickFilesWithBrowserAccept(options: { accept?: string; multiple?: boolean }): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = options.multiple ?? true;
    if (options.accept) input.accept = options.accept;
    input.style.display = "none";
    document.body.appendChild(input);
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      input.remove();
      resolve(files);
    };
    input.click();
  });
}

/** Android：把字节导出成用户指定位置的文件（ACTION_CREATE_DOCUMENT）。 */
/**
 * 新增（HoroSmith 2026-12-07，dev.9）：分片传输。
 *
 * 旧实现把整个文件 base64 塞进一条 WebMessage：几百 KB 以内没事，几 MB 的 resource.bin
 * 会让宿主解析失败/超时，界面上只看到「导出失败」，文件根本没落地。
 *
 * 修复（HoroSmith 2026-12-08，dev.10）：
 * - 片长 128 KB → 64 KB（单条消息更小，低端机/严格 ROM 也能稳定收）；
 * - 每次导出最多重试 2 轮（整轮重来，避免半截分片拼出坏文件）；
 * - 进度回调；「另存为」不再重试（否则会反复弹系统对话框）。
 */
const TRANSFER_CHUNK_SIZE = 64 * 1024;
const TRANSFER_ATTEMPTS = 2;

export interface ExportOutcome {
  /** 可展示的路径：`下载/制作表盘导出/resource.bin` 或应用专属目录的绝对路径。 */
  path: string;
  kind: "downloads" | "app" | "document" | "browser";
  /** 需要额外告诉用户的话（例如退到了应用专属目录）。 */
  note?: string;
}

export interface StorageState {
  api: number;
  granted: boolean;
  folder: string;
  appDir: string;
  /** Android 10+ 可走 MediaStore（免权限）；仅作诊断展示。 */
  mediaStore?: boolean;
  /** 公共下载目录的真实路径（应用专属目录回退时用于提示）。 */
  publicDir?: string;
}

/** 当前存储授权状态；浏览器调试返回 null。 */
export async function getStorageState(): Promise<StorageState | null> {
  if (!isHostBridgeReady()) return null;
  return callHost<StorageState>("fs.storageStatus", {}, 8000);
}

/**
 * 申请存储权限：Android 11+ 打开「所有文件访问权限」设置页，8–9 弹运行时授权框。
 * 返回 granted 只代表「此刻已授权」；系统设置页要等用户返回后才生效，界面需要在回到前台时再查一次。
 */
export async function requestStorageAccess(): Promise<{ started: boolean; granted: boolean } | null> {
  if (!isHostBridgeReady()) return null;
  return callHost<{ started: boolean; granted: boolean }>("fs.requestStorage", {}, 15000);
}

async function transferBytes(
  mode: "downloads" | "document",
  bytes: Uint8Array,
  name: string,
  options: { mime?: string; folder?: string; onProgress?: (ratio: number) => void } = {},
): Promise<{ kind: ExportOutcome["kind"]; path: string; note?: string }> {
  const mime = options.mime ?? "application/octet-stream";
  const folder = options.folder ?? "制作表盘导出";
  const attempts = mode === "document" ? 1 : TRANSFER_ATTEMPTS;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let token: string | null = null;
    try {
      const begin = await callHost<{ token: string }>("fs.transferBegin", { mode, name, mime, folder }, 300000);
      token = begin.token;
      const total = Math.max(1, Math.ceil(bytes.length / TRANSFER_CHUNK_SIZE));
      for (let index = 0; index < total; index += 1) {
        const offset = index * TRANSFER_CHUNK_SIZE;
        const slice = bytes.subarray(offset, Math.min(offset + TRANSFER_CHUNK_SIZE, bytes.length));
        await callHost("fs.transferChunk", { token, index, bytes: bytesToBase64(slice) }, 90000);
        options.onProgress?.((index + 1) / (total + 1));
      }
      const result = await callHost<{ kind: ExportOutcome["kind"]; path: string; note?: string }>(
        "fs.transferFinish",
        { token },
        180000,
      );
      token = null;
      options.onProgress?.(1);
      return result;
    } catch (error) {
      lastError = error;
      if (token) void callHost("fs.transferAbort", { token }).catch(() => undefined);
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("导出失败：宿主没有返回结果");
}

/**
 * 修复（dev.11）：完全没有宿主通道时的兜底。
 *
 * Android WebView 里 `<a href="data:…" download>` 不会「跳转失败」，而是交给宿主的
 * DownloadListener（MainActivity 里解析 data: 并写进下载目录）；普通浏览器里就是一次下载。
 * 这样即使桥彻底没建起来，用户也还有一条能真正落盘的路。
 */
function downloadViaDataUri(bytes: Uint8Array, name: string, mime: string): void {
  const href = `data:${mime};base64,${bytesToBase64(bytes)}`;
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = name;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => anchor.remove(), 0);
}

function downloadViaBlob(bytes: Uint8Array, name: string, mime: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function saveFileToDevice(
  bytes: Uint8Array,
  suggestedName: string,
  mime = "application/octet-stream",
  options: { onProgress?: (ratio: number) => void } = {},
): Promise<string | null> {
  if (isHostBridgeReady()) {
    const result = await transferBytes("document", bytes, suggestedName, { mime, onProgress: options.onProgress });
    return result.path;
  }
  if (isAndroidWebView()) {
    downloadViaDataUri(bytes, suggestedName, mime);
    return suggestedName;
  }
  downloadViaBlob(bytes, suggestedName, mime);
  return suggestedName;
}

/**
 * 新增（HoroSmith 2026-12-06，dev.8）：直接写到「下载/制作表盘导出/」，不弹系统保存框。
 *
 * 用户反馈：点导出后要在系统对话框里自己找目录，很不顺手，而且经常选完还是没结果。
 * Android 宿主用 MediaStore（10+ 免权限）或公共下载目录（8–9 要存储权限）写入，
 * 同名文件覆盖；浏览器调试模式退化为普通下载。
 * 返回可读路径（如 `下载/制作表盘导出/resource.bin`）。
 *
 * 修复（dev.11）：桥一条都不通时不再直接抛错，改走 data: 下载 + 宿主 DownloadListener。
 */
export async function exportBytesToDownloads(
  bytes: Uint8Array,
  name: string,
  options: { mime?: string; folder?: string; onProgress?: (ratio: number) => void } = {},
): Promise<ExportOutcome> {
  const mime = options.mime ?? "application/octet-stream";
  const folder = options.folder ?? "制作表盘导出";
  if (isHostBridgeReady()) {
    const result = await transferBytes("downloads", bytes, name, { mime, folder, onProgress: options.onProgress });
    return { path: result.path, kind: result.kind, note: result.note };
  }
  if (isAndroidWebView()) {
    downloadViaDataUri(bytes, name, mime);
    options.onProgress?.(1);
    return {
      path: `下载/${folder}/${name}`,
      kind: "browser",
      note: "宿主桥没连上，已改用系统「下载」通道保存；如果文件管理器里找不到，请重启应用后再导出一次。",
    };
  }
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    throw new Error("当前环境不支持直接下载，请用「另存为…」");
  }
  downloadViaBlob(bytes, name, mime);
  return { path: name, kind: "browser" };
}

async function findChild(parentUri: string, name: string): Promise<HostListEntry | null> {
  const entries = await callHost<HostListEntry[]>("fs.list", { uri: parentUri });
  return entries.find((entry) => entry.name === name) ?? null;
}

async function ensureDirectory(rootUri: string, path: string): Promise<string> {
  let current = rootUri;
  for (const part of path.split("/").filter(Boolean)) {
    const existing = await findChild(current, part);
    if (existing) {
      if (!existing.isDir) throw new HostBridgeError("E_IO", `${path} 中存在同名文件 ${part}`);
      current = existing.uri;
      continue;
    }
    const created = await callHost<{ uri: string }>("fs.mkdir", { parent: current, name: part });
    current = created.uri;
  }
  return current;
}

/** 把一组 {path, bytes} 写进用户选的 SAF 目录（保留相对目录结构）。 */
export async function saveTreeToDevice(files: DeviceFileEntry[]): Promise<{ uri: string; count: number } | null> {
  if (!isHostBridgeReady()) return null;
  const picked = await callHost<{ uri: string; name: string }>("fs.pickDirectory", { mode: "write" });
  let count = 0;
  for (const file of files) {
    const parts = file.path.replaceAll("\\", "/").split("/").filter(Boolean);
    if (parts.length === 0) continue;
    const fileName = parts.pop()!;
    const directoryUri = await ensureDirectory(picked.uri, parts.join("/"));
    const existing = await findChild(directoryUri, fileName);
    if (existing) {
      await callHost("fs.writeBytes", { uri: existing.uri, bytes: bytesToBase64(file.bytes), mode: "truncate" });
    } else {
      const created = await callHost<{ uri: string }>("fs.mkdir", { parent: directoryUri, name: fileName, type: "file" });
      await callHost("fs.writeBytes", { uri: created.uri, bytes: bytesToBase64(file.bytes), mode: "create" });
    }
    count += 1;
  }
  return { uri: picked.uri, count };
}

/** 单文件打开（素材导入的浏览器回退；Android 直接走 WebChromeClient 的原生选择器）。 */
export function pickFilesWithBrowser(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.style.display = "none";
    document.body.appendChild(input);
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      input.remove();
      resolve(files);
    };
    input.click();
  });
}
