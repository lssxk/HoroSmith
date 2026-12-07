/**
 * 虚拟文件系统（内存 + IndexedDB 持久化）
 *
 * 新增文件（非上游）：HoroSmith 2026-12-04。
 * 为什么需要：Android WebView 没有 File System Access API（showDirectoryPicker 不存在），
 * 上游工程 I/O 全部基于 FileSystemDirectoryHandle。这里的实现提供同构的最小句柄子集，
 * 让「工程存盘 / 资源读写 / 导出 resource.bin」沿用上游代码，不在 UI 里写第二套逻辑。
 *
 * 语义约定：
 *  - 写盘 = 写入内存树 + 150ms 防抖后快照到 IndexedDB（杀进程重开可恢复）；
 *  - 不做权限模型：目录树仅存在于应用沙箱内；
 *  - 与 SAF 的往返由 hostBridge 负责（导入/导出），不在这里碰 Android API。
 */

export interface VFileNode {
  kind: "file";
  data: Uint8Array;
  mtime: number;
  mime: string;
}

export interface VDirNode {
  kind: "dir";
  entries: Record<string, VNode>;
}

export type VNode = VFileNode | VDirNode;

const DB_NAME = "horosmith-workspace";
const STORE_NAME = "trees";
const ROOT_KEY = "active-root";
const PERSIST_DEBOUNCE_MS = 150;

let dbPromise: Promise<IDBDatabase | null> | null = null;
let activeRoot: VirtualDirectoryHandle | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistQueued = false;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, 1);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function notFound(message: string): DOMException {
  return new DOMException(message, "NotFoundError");
}

function typeMismatch(message: string): DOMException {
  return new DOMException(message, "TypeMismatchError");
}

function mimeOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".xml")) return "application/xml";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".bin")) return "application/octet-stream";
  return "";
}

function serializeNode(node: VNode): unknown {
  if (node.kind === "file") {
    return { kind: "file", data: node.data, mtime: node.mtime, mime: node.mime };
  }
  const entries: Record<string, unknown> = {};
  for (const [name, child] of Object.entries(node.entries)) entries[name] = serializeNode(child);
  return { kind: "dir", entries };
}

function deserializeNode(value: unknown, name: string): VNode {
  const record = value as { kind?: string; entries?: Record<string, unknown>; data?: Uint8Array; mtime?: number; mime?: string };
  if (record.kind === "dir") {
    const entries: Record<string, VNode> = {};
    for (const [childName, child] of Object.entries(record.entries ?? {})) entries[childName] = deserializeNode(child, childName);
    return { kind: "dir", entries };
  }
  return {
    kind: "file",
    data: record.data instanceof Uint8Array ? record.data.slice() : new Uint8Array(),
    mtime: typeof record.mtime === "number" ? record.mtime : Date.now(),
    mime: record.mime || mimeOf(name),
  };
}

async function writeSnapshot(): Promise<void> {
  const db = await openDb();
  const root = activeRoot;
  if (!db || !root) return;
  await new Promise<void>((resolve) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(
        { name: root.name, root: serializeNode(root.node) },
        ROOT_KEY,
      );
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function schedulePersist(): void {
  if (persistTimer !== null) {
    persistQueued = true;
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void writeSnapshot().finally(() => {
      if (persistQueued) {
        persistQueued = false;
        schedulePersist();
      }
    });
  }, PERSIST_DEBOUNCE_MS);
}

/** 立即落盘（保存工程 / 导出后调用，保证杀进程前一致）。 */
export async function flushVirtualFs(): Promise<void> {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await writeSnapshot();
}

function bytesToBlobPart(data: Uint8Array): BlobPart {
  return data as unknown as BlobPart;
}

type Chunk = FileSystemWriteChunkType;

export class VirtualFileHandle {
  readonly kind = "file" as const;
  readonly name: string;
  node: VFileNode;

  constructor(name: string, node: VFileNode) {
    this.name = name;
    this.node = node;
  }

  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return this === other || (other.kind === "file" && (other as VirtualFileHandle).node === this.node);
  }

  async queryPermission(): Promise<PermissionState> {
    return "granted";
  }

  async requestPermission(): Promise<PermissionState> {
    return "granted";
  }

  async getFile(): Promise<File> {
    return new File([bytesToBlobPart(this.node.data)], this.name, {
      type: this.node.mime || mimeOf(this.name),
      lastModified: this.node.mtime,
    });
  }

  async createWritable(): Promise<FileSystemWritableFileStream> {
    const handle = this;
    const chunks: Uint8Array[] = [];
    let closed = false;
    const collect = async (chunk: Chunk): Promise<void> => {
      let bytes: Uint8Array | null = null;
      if (typeof chunk === "string") bytes = new TextEncoder().encode(chunk);
      else if (chunk instanceof Blob) bytes = new Uint8Array(await chunk.arrayBuffer());
      else if (chunk instanceof ArrayBuffer) bytes = new Uint8Array(chunk);
      else if (ArrayBuffer.isView(chunk)) bytes = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength).slice();
      else if (chunk && typeof chunk === "object" && "data" in chunk) {
        const data = (chunk as { data: unknown }).data;
        await collect(data as Chunk);
        return;
      }
      if (bytes) chunks.push(bytes);
    };
    const writable = {
      async write(chunk: Chunk): Promise<void> {
        await collect(chunk);
      },
      async close(): Promise<void> {
        if (closed) return;
        closed = true;
        const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        handle.node.data = merged;
        handle.node.mtime = Date.now();
        handle.node.mime = mimeOf(handle.name);
        schedulePersist();
      },
      async abort(): Promise<void> {
        closed = true;
        chunks.length = 0;
      },
      async seek(): Promise<void> {
        // 上游只用顺序写；seek 不在最小契约内。
      },
      async truncate(): Promise<void> {
        // 同上。
      },
    };
    return writable as unknown as FileSystemWritableFileStream;
  }
}

export class VirtualDirectoryHandle {
  readonly kind = "directory" as const;
  readonly name: string;
  node: VDirNode;

  constructor(name: string, node: VDirNode) {
    this.name = name;
    this.node = node;
  }

  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return this === other || (other.kind === "directory" && (other as VirtualDirectoryHandle).node === this.node);
  }

  async queryPermission(): Promise<PermissionState> {
    return "granted";
  }

  async requestPermission(): Promise<PermissionState> {
    return "granted";
  }

  async getDirectoryHandle(name: string, options?: FileSystemGetDirectoryOptions): Promise<FileSystemDirectoryHandle> {
    const existing = this.node.entries[name];
    if (existing) {
      if (existing.kind !== "dir") throw typeMismatch(`${name} 不是目录`);
      return new VirtualDirectoryHandle(name, existing) as unknown as FileSystemDirectoryHandle;
    }
    if (!options?.create) throw notFound(`未找到目录 ${name}`);
    const created: VDirNode = { kind: "dir", entries: {} };
    this.node.entries[name] = created;
    schedulePersist();
    return new VirtualDirectoryHandle(name, created) as unknown as FileSystemDirectoryHandle;
  }

  async getFileHandle(name: string, options?: FileSystemGetFileOptions & { create?: boolean }): Promise<FileSystemFileHandle> {
    const existing = this.node.entries[name];
    if (existing) {
      if (existing.kind !== "file") throw typeMismatch(`${name} 不是文件`);
      return new VirtualFileHandle(name, existing) as unknown as FileSystemFileHandle;
    }
    const create = Boolean(options?.create);
    if (!create) throw notFound(`未找到文件 ${name}`);
    const created: VFileNode = { kind: "file", data: new Uint8Array(0), mtime: Date.now(), mime: mimeOf(name) };
    this.node.entries[name] = created;
    schedulePersist();
    return new VirtualFileHandle(name, created) as unknown as FileSystemFileHandle;
  }

  async removeEntry(name: string, options?: FileSystemRemoveOptions): Promise<void> {
    const existing = this.node.entries[name];
    if (!existing) throw notFound(`未找到条目 ${name}`);
    if (existing.kind === "dir" && !options?.recursive && Object.keys(existing.entries).length > 0) {
      throw new DOMException(`${name} 目录非空`, "InvalidModificationError");
    }
    delete this.node.entries[name];
    schedulePersist();
  }

  async *entries(): AsyncIterableIterator<[string, FileSystemHandle]> {
    for (const [name, child] of Object.entries(this.node.entries)) {
      if (child.kind === "dir") yield [name, new VirtualDirectoryHandle(name, child) as unknown as FileSystemHandle];
      else yield [name, new VirtualFileHandle(name, child) as unknown as FileSystemHandle];
    }
  }

  async *keys(): AsyncIterableIterator<string> {
    for await (const [name] of this.entries()) yield name;
  }

  async *values(): AsyncIterableIterator<FileSystemHandle> {
    for await (const [, handle] of this.entries()) yield handle;
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<[string, FileSystemHandle]> {
    return this.entries();
  }

  async resolve(): Promise<string[] | null> {
    return null;
  }
}

export function createVirtualRoot(name = "工程"): VirtualDirectoryHandle {
  const root: VDirNode = { kind: "dir", entries: {} };
  const handle = new VirtualDirectoryHandle(name, root);
  activeRoot = handle;
  schedulePersist();
  return handle;
}

export async function restoreVirtualRoot(): Promise<VirtualDirectoryHandle | null> {
  const db = await openDb();
  if (!db) return null;
  const stored = await new Promise<{ name?: string; root?: unknown } | null>((resolve) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(ROOT_KEY);
      request.onsuccess = () => resolve((request.result as { name?: string; root?: unknown } | undefined) ?? null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!stored?.root) return null;
  const node = deserializeNode(stored.root, stored.name ?? "工程");
  if (node.kind !== "dir") return null;
  const handle = new VirtualDirectoryHandle(stored.name ?? "工程", node);
  activeRoot = handle;
  return handle;
}

export async function clearVirtualWorkspace(): Promise<void> {
  const db = await openDb();
  activeRoot = null;
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(ROOT_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface VirtualFileEntry {
  path: string;
  bytes: Uint8Array;
  mtime?: number;
}

/** 递归读取整棵树（导出到 SAF 时用）。 */
export async function readVirtualTree(
  root: FileSystemDirectoryHandle,
  prefix = "",
  out: Array<{ path: string; data: Uint8Array }> = [],
): Promise<Array<{ path: string; data: Uint8Array }>> {
  for await (const [name, entry] of (root as unknown as VirtualDirectoryHandle).entries()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (entry.kind === "directory") await readVirtualTree(entry as FileSystemDirectoryHandle, path, out);
    else {
      const file = await (entry as FileSystemFileHandle).getFile();
      out.push({ path, data: new Uint8Array(await file.arrayBuffer()) });
    }
  }
  return out;
}

/** 把 {path, bytes} 列表灌入目录树（导入工程 / 素材时用）。 */
export async function importVirtualTree(
  root: FileSystemDirectoryHandle,
  entries: VirtualFileEntry[],
  options: { clear?: boolean } = {},
): Promise<void> {
  const rootHandle = root as unknown as VirtualDirectoryHandle;
  if (options.clear) {
    rootHandle.node.entries = {};
    schedulePersist();
  }
  for (const entry of entries) {
    const parts = entry.path.replaceAll("\\", "/").split("/").filter(Boolean);
    if (parts.length === 0) continue;
    let directory: FileSystemDirectoryHandle = root;
    for (const part of parts.slice(0, -1)) {
      directory = await directory.getDirectoryHandle(part, { create: true });
    }
    const fileName = parts[parts.length - 1];
    const target = (await directory.getFileHandle(fileName, { create: true }) as FileSystemFileHandle);
    const writable = await target.createWritable();
    await writable.write(entry.bytes as unknown as FileSystemWriteChunkType);
    await writable.close();
  }
  await flushVirtualFs();
}
