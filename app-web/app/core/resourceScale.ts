/**
 * 新增文件（HoroSmith 2026-12-05）：组件缩放 / 素材分辨率压缩。
 *
 * 格式事实（见 docs/format-notes.md）：Image 资源没有 w/h 字段，`<Layout>` 也只有 x/y；
 * 手表显示的尺寸 = 图片自身的像素尺寸。因此「把组件拉大/缩小」在格式层唯一正确的做法是
 * **重新采样素材像素**（缩小即自动压缩分辨率，resource.bin 随之变小），manifest 不需要新字段。
 *
 * 本模块只做纯规划（可单测）与浏览器侧重采样，不直接写 store：
 * - planResourceScale：算出当前尺寸、目标尺寸、要重采样的素材与文字字号；
 * - renderScaledAssets：按规划重新采样素材；
 * - applyResourceScale：规划 + 重采样 + 回调提交（由 UI 传入 store 的写入函数）。
 */
import type { Attributes, ProjectAsset, WatchfaceProject, WatchfaceResource } from "./model";
import { measureForPlacement, scaledSize } from "./layoutPlacement";
import { persistProjectAssets } from "./fs/assetSync";
import { toast } from "./fs/hostBridge";

export interface ScaleAssetTarget {
  path: string;
  width: number;
  height: number;
  /** 该素材被多少个资源条目引用（>1 表示共享，缩放会影响其他组件）。 */
  usage: number;
}

export interface ResourceScalePlan {
  kind: "image" | "text" | "unsupported";
  current: { width: number; height: number };
  target: { width: number; height: number };
  assets: ScaleAssetTarget[];
  /** 只含需要改的属性（目前只有文字类会改字号/宽高）。 */
  attrs: Attributes;
  unsupportedReason?: string;
}

export interface ScaleOptions {
  /** 平滑重采样（默认）或最近邻（像素风素材）。 */
  smoothing?: boolean;
  /** 只处理指定素材（共享素材确认「仅当前组件」时用）。 */
  onlyPaths?: string[];
  /** 直接给定目标尺寸（属性面板的 W/H 输入用），否则按 factor 等比缩放。 */
  target?: { width: number; height: number };
}

const REFERENCE_KEYS = ["ref", "image", "background", "indicatorImage", "unitIcon", "bg", "fg"] as const;

function refTargetName(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.startsWith("@") ? trimmed.slice(1) : null;
}

function resourceByName(project: Pick<WatchfaceProject, "resources">, name: string): WatchfaceResource | undefined {
  return project.resources.find((entry) => entry.attrs.name === name);
}

/** 统计整个工程里每个素材被多少条资源记录引用（判断是否为共享素材）。 */
export function countAssetUsage(project: Pick<WatchfaceProject, "resources">): Map<string, number> {
  const usage = new Map<string, number>();
  const add = (path: string | undefined) => {
    if (!path) return;
    const normalized = path.replaceAll("\\", "/");
    usage.set(normalized, (usage.get(normalized) ?? 0) + 1);
  };
  for (const resource of project.resources) {
    add(resource.attrs.src);
    for (const child of resource.children) add(child.attrs.src);
  }
  return usage;
}

/**
 * 收集一个资源实际绘制的图片素材路径（递归引用），供缩放使用。
 * 说明：图标/图集等被复用的素材会重复返回，调用方按路径去重。
 */
export function collectResourceImagePaths(
  project: Pick<WatchfaceProject, "resources">,
  resourceId: string,
  visited = new Set<string>(),
): string[] {
  const resource = project.resources.find((entry) => entry.id === resourceId);
  if (!resource || visited.has(resourceId)) return [];
  visited.add(resourceId);

  const paths: string[] = [];
  const push = (value: string | undefined) => {
    if (value) paths.push(value.replaceAll("\\", "/"));
  };
  push(resource.attrs.src);
  for (const child of resource.children) push(child.attrs.src);

  for (const key of REFERENCE_KEYS) {
    const target = refTargetName(resource.attrs[key]);
    if (target) {
      const referenced = resourceByName(project, target);
      if (referenced) paths.push(...collectResourceImagePaths(project, referenced.id, visited));
    }
  }
  for (const child of resource.children) {
    const target = refTargetName(child.attrs.ref);
    if (target) {
      const referenced = resourceByName(project, target);
      if (referenced) paths.push(...collectResourceImagePaths(project, referenced.id, visited));
    }
  }
  return paths;
}

function textScaleAttrs(resource: WatchfaceResource, ratio: number): Attributes {
  const attrs: Attributes = {};
  const fontSize = Number(resource.attrs.fontSize);
  if (Number.isFinite(fontSize) && fontSize > 0) {
    attrs.fontSize = String(Math.max(2, Math.min(400, Math.round(fontSize * ratio))));
  }
  for (const key of ["w", "h"] as const) {
    const value = Number(resource.attrs[key]);
    if (Number.isFinite(value) && value > 0) {
      attrs[key] = String(Math.max(1, Math.round(value * ratio)));
    }
  }
  return attrs;
}

/** 读一个必须为正的尺寸；非有限值一律当 0（表示「量不出来」）。 */
function positiveSide(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/** 素材的「原始」像素尺寸：缩放过就取缩放前记下的原始值，否则就是当前像素尺寸。 */
export function originalAssetSize(asset: Pick<ProjectAsset, "width" | "height" | "originalWidth" | "originalHeight"> | undefined): { width: number; height: number } | null {
  if (!asset) return null;
  const width = positiveSide(asset.originalWidth) || positiveSide(asset.width);
  const height = positiveSide(asset.originalHeight) || positiveSide(asset.height);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

/**
 * 新增（HoroSmith 2026-12-07，2.1.1）：把组件还原到素材的原始分辨率。
 *
 * 缩小是真的压缩素材像素，旧实现无法恢复；现在缩放时会保留原始字节（见 ProjectAsset 注释），
 * 属性面板的「还原原始尺寸」就按这个倍率把组件放大回原始像素。
 * 返回 null 表示没有可还原的原始素材（没缩放过或素材尺寸未知）。
 */
export function restoreTargetOf(
  project: Pick<WatchfaceProject, "resources" | "assets">,
  resource: WatchfaceResource,
): { width: number; height: number } | null {
  const current = measureForPlacement(project, resource);
  if (resource.type === "DataItemText") return null;
  const currentWidth = positiveSide(current.width);
  const currentHeight = positiveSide(current.height);
  if (currentWidth <= 0 || currentHeight <= 0) return null;
  const unique = [...new Set(collectResourceImagePaths(project, resource.id))];
  let factor = 0;
  for (const path of unique) {
    const asset = project.assets[path];
    const original = originalAssetSize(asset);
    const currentWidth = positiveSide(asset?.width);
    if (!original || currentWidth <= 0) continue;
    factor = Math.max(factor, original.width / currentWidth);
  }
  if (!(factor > 1.001)) return null;
  const width = Math.max(1, Math.round(currentWidth * factor));
  const height = Math.max(1, Math.round(currentHeight * factor));
  if (width <= 0 || height <= 0) return null;
  return scaledSize(width, height, 1);
}

/**
 * 规划一次缩放。
 * @param factor 目标尺寸 / 当前尺寸（>1 放大，<1 缩小）；options.target 存在时按目标尺寸反推。
 */
export function planResourceScale(
  project: Pick<WatchfaceProject, "resources" | "assets">,
  resource: WatchfaceResource,
  factor: number,
  options: ScaleOptions = {},
): ResourceScalePlan {
  const measured = measureForPlacement(project, resource);
  const current = { width: positiveSide(measured.width), height: positiveSide(measured.height) };
  // 修复（2.1.1）：目标尺寸/倍率一律先做有限性检查，避免 NaN 传进 canvas（0×0 坏 PNG）。
  const target = options.target && Number.isFinite(options.target.width) && Number.isFinite(options.target.height)
    ? { width: Math.max(1, Math.round(options.target.width)), height: Math.max(1, Math.round(options.target.height)) }
    : null;
  const ratio = target && current.width > 0
    ? target.width / current.width
    : (Number.isFinite(factor) && factor > 0 ? factor : 1);

  if (resource.type === "DataItemText") {
    const attrs = textScaleAttrs(resource, ratio);
    const next = target ?? {
      width: Number(attrs.w) || Math.max(1, Math.round(current.width * ratio)),
      height: Number(attrs.h) || Math.max(1, Math.round(current.height * ratio)),
    };
    return { kind: "text", current, target: next, assets: [], attrs };
  }

  const usage = countAssetUsage(project);
  const unique = [...new Set(collectResourceImagePaths(project, resource.id))];
  const existing = unique.filter((path) => project.assets[path]);
  if (existing.length === 0) {
    return {
      kind: "unsupported",
      current,
      target: current,
      assets: [],
      attrs: {},
      unsupportedReason: "这个组件还没有可缩放的图片素材：先在「所需素材」里选一张图",
    };
  }
  /**
   * 组件级缩放倍率：所有素材共用同一个倍率（数字图集 12 帧、多位数都要按组件整体缩放）。
   * 注意不能拿「单帧宽度」当分母 —— 2 位数组件（两个帧并排）会把帧放大成组件宽度。
   */
  const componentRatio = target
    ? (current.width > 0
        ? target.width / current.width
        : current.height > 0
          ? target.height / current.height
          : 1)
    : ratio;
  const assets = existing.map((path) => {
    const asset = project.assets[path];
    const baseWidth = positiveSide(asset?.width);
    const baseHeight = positiveSide(asset?.height);
    let assetTarget: { width: number; height: number };
    if (baseWidth > 0 && baseHeight > 0) {
      assetTarget = scaledSize(baseWidth, baseHeight, componentRatio);
    } else if (target && existing.length === 1) {
      // 素材元数据没量出来、但用户直接填了目标尺寸：就按目标尺寸建图。
      assetTarget = scaledSize(target.width, target.height, 1);
    } else {
      assetTarget = scaledSize(baseWidth || 1, baseHeight || 1, componentRatio);
    }
    return { path, width: assetTarget.width, height: assetTarget.height, usage: usage.get(path) ?? 0 };
  });
  const measuredTarget = target ?? scaledSize(current.width || 1, current.height || 1, ratio);
  return { kind: "image", current, target: measuredTarget, assets, attrs: {} };
}

/**
 * 缩放后保持视觉中心的 Layout 坐标修正。
 * 图片的 x/y 是锚点：左锚点要左移一半差值，右锚点右移一半，居中锚点不动；y 始终是上边界。
 */
export function layoutAnchorAdjustments(
  project: Pick<WatchfaceProject, "themes" | "resources">,
  resource: WatchfaceResource,
  nextWidth: number,
  nextHeight: number,
): Array<{ themeId: string; layoutId: string; x: number; y: number }> {
  const name = resource.attrs.name;
  const current = measureForPlacement(project as Pick<WatchfaceProject, "resources" | "assets">, resource);
  const deltaWidth = nextWidth - current.width;
  const deltaHeight = nextHeight - current.height;
  if (deltaWidth === 0 && deltaHeight === 0) return [];
  const align = resource.type === "DataItemText" ? undefined : resource.attrs.align;
  const anchor = align === "center" ? 0.5 : align === "right" ? 1 : 0;
  const updates: Array<{ themeId: string; layoutId: string; x: number; y: number }> = [];
  for (const theme of project.themes) {
    for (const layout of theme.layouts) {
      if (layout.attrs.ref !== `@${name}`) continue;
      updates.push({
        themeId: theme.id,
        layoutId: layout.id,
        x: align === "center" ? Number(layout.attrs.x || 0) : Math.round(Number(layout.attrs.x || 0) - deltaWidth * (0.5 - anchor)),
        y: Math.round(Number(layout.attrs.y || 0) - deltaHeight / 2),
      });
    }
  }
  return updates;
}

/** 需要用户确认的共享素材（会被多个组件使用）。 */
export function sharedAssets(plan: ResourceScalePlan): ScaleAssetTarget[] {
  return plan.assets.filter((asset) => asset.usage > 1);
}

function canResize(): boolean {
  return typeof document !== "undefined" && typeof createImageBitmap === "function";
}

async function resizedPngBlob(
  source: Blob,
  width: number,
  height: number,
  smoothing: boolean,
): Promise<{ blob: Blob; width: number; height: number }> {
  // 修复（2.1.1）：目标尺寸必须能落到正整数画布上；NaN/0 会被 canvas 静默当成 0×0，
  // toBlob 产出一张坏 PNG（真机表现：分辨率 0×0、纯色、画布上不显示）。
  const targetWidth = Math.max(1, Math.round(Number(width)));
  const targetHeight = Math.max(1, Math.round(Number(height)));
  if (!Number.isFinite(targetWidth) || !Number.isFinite(targetHeight) || targetWidth <= 0 || targetHeight <= 0) {
    throw new Error(`缩放目标尺寸无效（${width}×${height}），请重新输入宽高`);
  }
  const bitmap = await createImageBitmap(source);
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建 2D 画布上下文");
  context.imageSmoothingEnabled = smoothing;
  context.imageSmoothingQuality = smoothing ? "high" : "low";
  context.clearRect(0, 0, targetWidth, targetHeight);
  context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
  bitmap.close?.();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("重新采样素材失败（toBlob 返回空）");
  if (blob.size <= 0) throw new Error("重新采样素材失败（生成的文件是空的）");
  return { blob, width: targetWidth, height: targetHeight };
}

/**
 * 新增（HoroSmith 2026-12-07，2.1.1 修订）：把一张素材整体重采样到指定尺寸（导出前修复「图集帧比画布还大」用）。
 * 返回 null 表示环境不支持或素材已坏，调用方应原样保留。
 */
export async function resampleAssetTo(
  asset: ProjectAsset,
  width: number,
  height: number,
): Promise<ProjectAsset | null> {
  if (!canResize()) return null;
  const targetWidth = Math.max(1, Math.round(Number(width)));
  const targetHeight = Math.max(1, Math.round(Number(height)));
  if (!Number.isFinite(targetWidth) || !Number.isFinite(targetHeight)) return null;
  try {
    const source = asset.originalBlob ?? asset.blob;
    const original = originalAssetSize(asset);
    const resized = await resizedPngBlob(source, targetWidth, targetHeight, true);
    return {
      ...asset,
      blob: resized.blob,
      url: URL.createObjectURL(resized.blob),
      width: resized.width,
      height: resized.height,
      imageMetadataLoaded: true,
      lastModified: Date.now(),
      previewBlob: undefined,
      originalBlob: source,
      originalWidth: original?.width ?? targetWidth,
      originalHeight: original?.height ?? targetHeight,
    };
  } catch {
    return null;
  }
}

/**
 * 执行重采样，返回可直接替换进 project.assets 的新素材表。
 * 路径保持不变，内容统一转成 PNG（编码器按字节识别格式，扩展名只影响资源管理器显示）。
 *
 * 修复（HoroSmith 2026-12-07，2.1.1）：每次都从**原始素材**重采样，并记住原始字节/尺寸。
 * 这样「缩小 → 放大」能回到原始清晰度（旧实现放大的是已经压小的糊图），
 * 同时连续缩放不再逐次累积误差。
 */
export async function renderScaledAssets(
  project: Pick<WatchfaceProject, "assets">,
  plan: ResourceScalePlan,
  options: ScaleOptions = {},
): Promise<Record<string, ProjectAsset>> {
  if (plan.kind !== "image") return {};
  if (!canResize()) throw new Error("当前环境不支持图片重采样（请在 App 内操作）");
  const nextAssets: Record<string, ProjectAsset> = {};
  for (const target of plan.assets) {
    if (options.onlyPaths && !options.onlyPaths.includes(target.path)) continue;
    const asset = project.assets[target.path];
    if (!asset) continue;
    const original = originalAssetSize(asset);
    const sourceBlob = asset.originalBlob ?? asset.blob;
    const sourceWidth = original?.width ?? positiveSide(asset.width);
    const sourceHeight = original?.height ?? positiveSide(asset.height);
    if (sourceWidth <= 0 || sourceHeight <= 0) {
      throw new Error(`素材「${target.path}」的像素尺寸未知，无法缩放；请重新选择一张图片`);
    }
    const resized = await resizedPngBlob(sourceBlob, target.width, target.height, options.smoothing ?? true);
    // 注意：不要 revoke 旧 blob URL —— 撤销/历史快照仍引用同一个 asset 对象，
    // 释放后「撤销缩放」会显示不出原来的图。
    nextAssets[target.path] = {
      ...asset,
      blob: resized.blob,
      url: URL.createObjectURL(resized.blob),
      width: resized.width,
      height: resized.height,
      imageMetadataLoaded: true,
      lastModified: Date.now(),
      previewBlob: undefined,
      // 只在第一次缩放时记录原始素材；后续缩放继续沿用同一份原始字节。
      originalBlob: asset.originalBlob ?? asset.blob,
      originalWidth: original?.width ?? positiveSide(asset.width),
      originalHeight: original?.height ?? positiveSide(asset.height),
    };
  }
  return nextAssets;
}

/**
 * 一步完成：规划 → 重采样 → 回调提交（UI 侧传入 store.applyScaledResource）。
 * 返回实际生效的缩放计划，便于提示「已压缩到 120×120」。
 */
export async function applyResourceScale(
  project: WatchfaceProject,
  resource: WatchfaceResource,
  factor: number,
  commit: (attrs: Attributes, assets: Record<string, ProjectAsset>) => void,
  options: ScaleOptions = {},
): Promise<ResourceScalePlan> {
  const plan = planResourceScale(project, resource, factor, options);
  if (plan.kind === "image") {
    if (plan.assets.length === 0) return plan;
    const assets = await renderScaledAssets(project, plan, options);
    commit(plan.attrs, assets);
    /**
     * 修复（HoroSmith 2026-12-07，dev.9）：缩放后的 PNG 必须立刻写回工程目录。
     * 只放进内存的话，素材页在窗口 focus / 回到前台时扫描 resources/ 会拿磁盘旧图覆盖，
     * 表现就是「导出完成或切后台再切回来，缩放变回原比例」。
     */
    const written = Object.values(assets);
    if (written.length > 0) {
      try {
        await persistProjectAssets(written);
      } catch (error) {
        toast(`缩放已生效，但写入素材文件失败：${error instanceof Error ? error.message : "未知错误"}`);
      }
    }
  } else if (plan.kind === "text") {
    commit(plan.attrs, {});
  }
  return plan;
}
