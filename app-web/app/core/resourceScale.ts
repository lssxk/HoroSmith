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
  const current = measureForPlacement(project, resource);
  const ratio = options.target && current.width > 0
    ? options.target.width / current.width
    : (Number.isFinite(factor) && factor > 0 ? factor : 1);

  if (resource.type === "DataItemText") {
    const attrs = textScaleAttrs(resource, ratio);
    const target = options.target ?? {
      width: Number(attrs.w) || Math.max(1, Math.round(current.width * ratio)),
      height: Number(attrs.h) || Math.max(1, Math.round(current.height * ratio)),
    };
    return { kind: "text", current, target, assets: [], attrs };
  }

  const usage = countAssetUsage(project);
  const unique = [...new Set(collectResourceImagePaths(project, resource.id))];
  if (unique.length === 0) {
    return {
      kind: "unsupported",
      current,
      target: current,
      assets: [],
      attrs: {},
      unsupportedReason: "这个组件没有可缩放的图片素材，尺寸由文字或参数决定",
    };
  }
  const assets = unique.map((path) => {
    const asset = project.assets[path];
    const base = {
      width: asset?.width || current.width,
      height: asset?.height || current.height,
    };
    const target = options.target
      ? scaledSize(base.width, base.height, options.target.width / Math.max(1, current.width))
      : scaledSize(base.width, base.height, ratio);
    return { path, width: target.width, height: target.height, usage: usage.get(path) ?? 0 };
  });
  const measuredTarget = options.target ?? {
    width: Math.max(1, Math.round(current.width * ratio)),
    height: Math.max(1, Math.round(current.height * ratio)),
  };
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

async function resizedPngBlob(asset: ProjectAsset, width: number, height: number, smoothing: boolean): Promise<Blob> {
  const targetWidth = Math.max(1, Math.round(width));
  const targetHeight = Math.max(1, Math.round(height));
  const bitmap = await createImageBitmap(asset.blob);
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
  return blob;
}

/**
 * 执行重采样，返回可直接替换进 project.assets 的新素材表。
 * 路径保持不变，内容统一转成 PNG（编码器按字节识别格式，扩展名只影响资源管理器显示）。
 */
export async function renderScaledAssets(
  project: Pick<WatchfaceProject, "assets">,
  plan: ResourceScalePlan,
  options: ScaleOptions = {},
): Promise<Record<string, ProjectAsset>> {
  if (plan.kind !== "image") return {};
  if (!canResize()) throw new Error("当前环境不支持图片重采样");
  const nextAssets: Record<string, ProjectAsset> = {};
  for (const target of plan.assets) {
    if (options.onlyPaths && !options.onlyPaths.includes(target.path)) continue;
    const asset = project.assets[target.path];
    if (!asset) continue;
    const blob = await resizedPngBlob(asset, target.width, target.height, options.smoothing ?? true);
    nextAssets[target.path] = {
      ...asset,
      blob,
      url: URL.createObjectURL(blob),
      width: target.width,
      height: target.height,
      imageMetadataLoaded: true,
      lastModified: Date.now(),
      previewBlob: undefined,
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
