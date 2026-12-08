/**
 * 新增文件（HoroSmith 2026-12-05）：素材导入的共用入口。
 *
 * 手机端「从手机导入」拿到的不是 File 对象，而是宿主桥回传的字节；
 * 这里统一转成 File → 候选素材，并补三件事：
 * 1. 量出图片像素尺寸（组件才能按真实大小居中落到画布）；
 * 2. 非 PNG 的位图（JPG / WebP / GIF / BMP）导入时转成 PNG
 *    （表盘格式只认 PNG，见 `core/imageImport.ts`；修复 2.1.1「JPG 导入后尺寸读不出来」）；
 * 3. 重名时自动改名（`logo.png` → `logo_2.png`），手机上没有桌面那种冲突弹窗的耐心。
 */
import type { ProjectAsset, WatchfaceProject } from "./model";
import {
  createAssetImportCandidates,
  loadAssetMetadata,
  writeResourceAssets,
  type ResourceFileProgress,
} from "./projectIO";
import { normalizePath } from "./model";
import {
  convertRasterAssetToPng,
  decodeRasterSize,
  isPngBlob,
  isRasterImagePath,
  pngPathFor,
  type RasterDecodeDeps,
  type RasterPngResult,
} from "./imageImport";

export interface ImportedAssetDownscale {
  path: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
}

export interface ImportFilesResult {
  paths: string[];
  assets: Record<string, ProjectAsset>;
  folders: string[];
  /** 新增（2.1.1 修复）：原本不是 PNG、已被转成 PNG 的素材路径。 */
  convertedPaths: string[];
  /** 新增（2.1.1 修复）：原像素超过上限、被等比缩小的素材（界面要如实提示）。 */
  downscaled: ImportedAssetDownscale[];
  /** 新增（2.1.1 修复）：图片解码失败、量不出尺寸的素材（文件可能损坏）。 */
  dimensionMissing: string[];
}

export interface PreparedImportedAsset {
  asset: ProjectAsset;
  /** 原文件内容不是 PNG（已重编码或只是改了扩展名）。 */
  converted: boolean;
  downscaled?: RasterPngResult;
  /** 图片文件但量不出像素尺寸。 */
  dimensionMissing?: boolean;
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
 * 把「选到的文件」变成可进工程的素材：量尺寸；不是 PNG 的位图转成 PNG。
 * 非图片素材（字体 / 脚本 / 文本）原样返回。
 */
export async function prepareImportedAsset(
  asset: ProjectAsset,
  deps: RasterDecodeDeps = {},
): Promise<PreparedImportedAsset> {
  const raster = isRasterImagePath(asset.path) || asset.blob.type.startsWith("image/");
  if (!raster) return { asset, converted: false };

  if (await isPngBlob(asset.blob)) {
    // 内容已经是 PNG：只修正扩展名（有些系统选择器会回传没有后缀 / 后缀不对的名字），
    // 再量一次尺寸（解码实现可注入，单测里给假实现）。
    const expected = pngPathFor(asset.path);
    const renamed = expected === normalizePath(asset.path) ? asset : { ...asset, path: expected };
    const size = await decodeRasterSize(renamed.blob, deps);
    const measured = size
      ? { ...renamed, width: size.width, height: size.height, imageMetadataLoaded: true }
      : await loadAssetMetadata(renamed);
    return {
      asset: measured,
      converted: expected !== normalizePath(asset.path),
      dimensionMissing: !(measured.width && measured.height),
    };
  }

  const converted = await convertRasterAssetToPng(asset, deps);
  if (!converted) {
    // 解不出来（坏图 / 老内核没有 createImageBitmap）：保留原文件，但如实标记尺寸缺失。
    const measured = await loadAssetMetadata(asset);
    return {
      asset: measured,
      converted: false,
      dimensionMissing: !(measured.width && measured.height),
    };
  }
  return { asset: converted.asset, converted: true, downscaled: converted.downscaled };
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
  /** 单测用：jsdom 没有 canvas / createImageBitmap，注入假的解码实现。 */
  decodeDeps?: RasterDecodeDeps;
}): Promise<ImportFilesResult> {
  const { project, files, folder = "", directory, onProgress, decodeDeps } = options;
  const candidates = createAssetImportCandidates(files, folder);
  const taken = new Set<string>();
  const prepared: ProjectAsset[] = [];
  const convertedPaths: string[] = [];
  const downscaled: ImportedAssetDownscale[] = [];
  const dimensionMissing: string[] = [];

  for (const candidate of candidates) {
    let ready: PreparedImportedAsset;
    try {
      ready = await prepareImportedAsset(candidate.asset, decodeDeps ?? {});
    } catch {
      ready = { asset: candidate.asset, converted: false };
    }
    // 先转码再定路径：`logo.jpg` → `logo.png` 之后才和工程里已有的 png 比冲突。
    const path = uniqueAssetPath(project, taken, ready.asset.path);
    taken.add(path);
    const asset = path === ready.asset.path ? ready.asset : { ...ready.asset, path };
    if (ready.converted) convertedPaths.push(path);
    if (ready.dimensionMissing) dimensionMissing.push(path);
    if (ready.downscaled) {
      downscaled.push({
        path,
        width: ready.downscaled.width,
        height: ready.downscaled.height,
        sourceWidth: ready.downscaled.sourceWidth,
        sourceHeight: ready.downscaled.sourceHeight,
      });
    }
    prepared.push(asset);
  }
  if (prepared.length === 0) {
    return { paths: [], assets: {}, folders: [], convertedPaths: [], downscaled: [], dimensionMissing: [] };
  }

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
    convertedPaths,
    downscaled,
    dimensionMissing,
  };
}
