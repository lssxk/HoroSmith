/**
 * 新增文件（HoroSmith 2026-12-07，dev.9）：内存素材 → 工程目录的写回与「待写入」保护。
 *
 * 用户反馈「修改完图片缩放之后，导出完成或者切后台再切回来，缩放就变回原比例」。
 * 根因不在缩放算法，而在**缩放后的 PNG 只活在内存里**：
 *   1. 缩放（resourceScale）把重采样后的 Blob 换进 project.assets，manifest 里本来就没有尺寸字段，
 *      图片尺寸就是像素尺寸 —— manifest 保存得再勤也没用；
 *   2. 素材页（Sidebar）在窗口 focus / 回到前台时会重新扫描 resources/ 目录，
 *      发现磁盘上的 PNG 还是原来的尺寸，就把整个素材表换成磁盘版本 → 画布按原尺寸重排；
 *   3. 导出完成后同理：只要触发一次扫描（离开应用去文件管理里看导出结果再回来），缩放就丢了。
 *
 * 所以缩放必须「立刻落盘」，并且扫描期间不能拿磁盘旧图覆盖内存新图。
 * 这个模块只做两件事：登记当前工程目录、把素材字节写进去并标记「写入中」。
 */
import type { ProjectAsset } from "../model";
import { writeResourceAssets } from "../projectIO";
import { flushVirtualFs } from "./virtualFs";

let activeDirectory: FileSystemDirectoryHandle | null = null;

/** 由 App 在切换/打开工程时登记，缩放后无需再层层透传目录句柄。 */
export function setActiveProjectDirectory(directory: FileSystemDirectoryHandle | null): void {
  activeDirectory = directory;
}

export function getActiveProjectDirectory(): FileSystemDirectoryHandle | null {
  return activeDirectory;
}

const pendingPaths = new Set<string>();

function normalize(path: string): string {
  return path.replaceAll("\\", "/");
}

export function markAssetWritePending(paths: readonly string[]): void {
  for (const path of paths) pendingPaths.add(normalize(path));
}

export function clearAssetWritePending(paths: readonly string[]): void {
  for (const path of paths) pendingPaths.delete(normalize(path));
}

export function isAssetWritePending(path: string): boolean {
  return pendingPaths.has(normalize(path));
}

/**
 * 把内存里的素材字节写回工程目录（resources/ 下保持原路径），并提交虚拟文件系统。
 * 返回 true 表示确实写入了；没有工程目录（浏览器调试 / 单元测试）时返回 false，不报错。
 */
export async function persistProjectAssets(assets: readonly ProjectAsset[]): Promise<boolean> {
  const directory = activeDirectory;
  const list = assets.filter((asset) => asset?.path && asset.blob);
  if (!directory || list.length === 0) return false;
  const paths = list.map((asset) => asset.path);
  markAssetWritePending(paths);
  try {
    await writeResourceAssets(directory, [...list]);
    await flushVirtualFs();
    return true;
  } finally {
    clearAssetWritePending(paths);
  }
}

/**
 * 合并磁盘扫描结果与内存素材：仍在写入中的路径以内存为准，
 * 其余照常采用磁盘版本（用户从外部替换素材时仍然会被识别）。
 */
export function mergePendingAssets(
  diskAssets: Record<string, ProjectAsset>,
  memoryAssets: Record<string, ProjectAsset>,
  release: (asset: ProjectAsset) => void = () => undefined,
): Record<string, ProjectAsset> {
  let changed = false;
  const merged: Record<string, ProjectAsset> = { ...diskAssets };
  for (const [path, asset] of Object.entries(memoryAssets)) {
    /**
     * 修改（HoroSmith 2026-12-07，2.1.1）：即使不在写入中，也要把「缩放前的原始素材」
     * 从内存带到磁盘版本上。否则切后台/离开页面再回来，磁盘扫描会覆盖内存素材表，
     * 原始字节丢失 —— 属性面板的「还原原始尺寸」就消失了（真机反馈「放大也不能还原」）。
     */
    if (asset.originalBlob && merged[path] && merged[path] !== asset) {
      const diskAsset = merged[path];
      if (diskAsset.originalBlob === asset.originalBlob) continue;
      merged[path] = {
        ...diskAsset,
        originalBlob: asset.originalBlob,
        originalWidth: asset.originalWidth ?? diskAsset.originalWidth,
        originalHeight: asset.originalHeight ?? diskAsset.originalHeight,
      };
      changed = true;
    }
    if (!isAssetWritePending(path)) continue;
    if (merged[path] === asset) continue;
    const stale = merged[path];
    if (stale) release(stale);
    merged[path] = asset;
    changed = true;
  }
  return changed ? merged : diskAssets;
}
