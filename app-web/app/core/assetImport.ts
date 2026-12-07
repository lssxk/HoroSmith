/**
 * 新增文件（HoroSmith 2026-12-05）：素材导入的共用入口。
 *
 * 手机端「从手机导入」拿到的不是 File 对象，而是宿主桥回传的字节；
 * 这里统一转成 File → 候选素材，并补两件事：
 * 1. 立刻量出图片像素尺寸（组件才能按真实大小居中落到画布）；
 * 2. 重名时自动改名（`logo.png` → `logo_2.png`），手机上没有桌面那种冲突弹窗的耐心。
 */
import type { ProjectAsset, WatchfaceProject } from "./model";
import {
  createAssetImportCandidates,
  loadAssetMetadata,
  writeResourceAssets,
  type ResourceFileProgress,
} from "./projectIO";
import { normalizePath } from "./model";

export interface ImportFilesResult {
  paths: string[];
  assets: Record<string, ProjectAsset>;
  folders: string[];
}

function uniqueAssetPath(project: WatchfaceProject, taken: Set<string>, path: string): string {
  const normalized = normalizePath(path);
  if (!project.assets[normalized] && !taken.has(normalized)) return normalized;
  const slash = normalized.lastIndexOf("/");
  const directory = slash >= 0 ? normalized.slice(0, slash + 1) : "";
  const fileName = normalized.slice(directory.length);
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = dot > 0 ? fileName.slice(dot) : "";
  let index = 2;
  let candidate = `${directory}${stem}_${index}${extension}`;
  while (project.assets[candidate] || taken.has(candidate)) {
    index += 1;
    candidate = `${directory}${stem}_${index}${extension}`;
  }
  return candidate;
}

/** 从手机/浏览器选到的字节构造 File（浏览器 File 构造器在 WebView 内可用）。 */
export function filesFromPicked(picked: Array<{ name: string; mime: string; bytes: Uint8Array }>): File[] {
  return picked.map((entry) => new File([entry.bytes as unknown as BlobPart], entry.name, { type: entry.mime }));
}

/**
 * 把文件导入资源库。
 * @param folder 目标子目录（相对 resources/，空串表示根）
 */
export async function importFilesToProject(options: {
  project: WatchfaceProject;
  files: File[];
  folder?: string;
  directory?: FileSystemDirectoryHandle | null;
  onProgress?: (progress: ResourceFileProgress) => void;
}): Promise<ImportFilesResult> {
  const { project, files, folder = "", directory, onProgress } = options;
  const candidates = createAssetImportCandidates(files, folder);
  const taken = new Set<string>();
  const prepared: ProjectAsset[] = [];

  for (const candidate of candidates) {
    const path = uniqueAssetPath(project, taken, candidate.asset.path);
    taken.add(path);
    const withPath = path === candidate.asset.path ? candidate.asset : { ...candidate.asset, path };
    try {
      prepared.push(await loadAssetMetadata(withPath));
    } catch {
      prepared.push(withPath);
    }
  }
  if (prepared.length === 0) return { paths: [], assets: {}, folders: [] };

  if (directory) {
    try {
      await writeResourceAssets(directory, prepared, onProgress);
    } catch (error) {
      for (const asset of prepared) URL.revokeObjectURL(asset.url);
      throw error;
    }
  }

  const assets = { ...project.assets };
  const folders = new Set(project.assetFolders ?? []);
  for (const asset of prepared) {
    assets[asset.path] = asset;
    const parts = asset.path.split("/");
    parts.pop();
    for (let index = 1; index <= parts.length; index += 1) {
      folders.add(parts.slice(0, index).join("/"));
    }
  }
  return {
    paths: prepared.map((asset) => asset.path),
    assets,
    folders: [...folders].sort(),
  };
}
