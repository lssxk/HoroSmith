/**
 * 新增文件（HoroSmith 2026-12-05）：布局落点计算。
 *
 * 背景：上游的 x/y 是「锚点坐标」，语义取决于资源自身的 align 属性：
 * - align 缺省 / left：坐标是元素左上角；
 * - align=center：坐标是元素水平中心，渲染时靠 translateX(-50%) 回推；
 * - align=right：坐标是元素右边界，渲染时靠 translateX(-100%) 回推；
 * - DataItemText 例外：始终按左上角处理（见 CanvasStage.layoutAnchorTransform）。
 *
 * 因此「放到画布中心」不能用画布中心直接填 x/y，必须按锚点换算，否则元素会偏到右下角。
 * 这里集中一份纯函数，画布、属性面板、store 都复用，避免三处各算一套。
 */
import { measureResource } from "./measure";
import type { WatchfaceProject, WatchfaceResource } from "./model";

export interface PlacementCanvas {
  width: number;
  height: number;
}

export interface PlacementElement {
  width: number;
  height: number;
  align?: string;
}

/** 锚点系数：0 = 左上角，0.5 = 水平中心，1 = 右边界。 */
export function layoutAnchorOffsetFactor(align: string | undefined, resourceType?: string): number {
  if (resourceType === "DataItemText") return 0;
  return align === "center" ? 0.5 : align === "right" ? 1 : 0;
}

/** 计算元素居中放置时的锚点坐标（与画布渲染的 transform 语义保持一致）。 */
export function computeCenterCoordinates(canvas: PlacementCanvas, element: PlacementElement): { x: number; y: number } {
  const align = element.align;
  let x: number;
  if (align === "center") {
    x = Math.round(canvas.width / 2);
  } else if (align === "right") {
    x = Math.round(canvas.width / 2 + element.width / 2);
  } else {
    x = Math.round((canvas.width - element.width) / 2);
  }
  const y = Math.round((canvas.height - element.height) / 2);
  return { x, y };
}

/** 量出资源的渲染尺寸（图片取资源自身像素尺寸，文字/组合走 measure 递归）。 */
export function measureForPlacement(
  project: Pick<WatchfaceProject, "resources" | "assets">,
  resource: WatchfaceResource,
): { width: number; height: number } {
  const measured = measureResource(project, resource, "");
  const explicitWidth = Number(resource.attrs.w);
  const explicitHeight = Number(resource.attrs.h);
  return {
    width: measured.width || (Number.isFinite(explicitWidth) && explicitWidth > 0 ? explicitWidth : 0),
    height: measured.height || (Number.isFinite(explicitHeight) && explicitHeight > 0 ? explicitHeight : 0),
  };
}

/** 资源放到当前画布中心时应写入 Layout 的 x/y。 */
export function placementForResource(
  project: Pick<WatchfaceProject, "canvas" | "resources" | "assets">,
  resource: WatchfaceResource,
): { x: number; y: number; width: number; height: number } {
  const size = measureForPlacement(project, resource);
  // DataItemText 的 x 始终是左边界（见 layoutAnchorTransform），不能按 center/right 回推。
  const align = resource.type === "DataItemText" ? undefined : resource.attrs.align;
  const center = computeCenterCoordinates(project.canvas, { ...size, align });
  return { ...center, ...size };
}

/**
 * 缩放后的目标尺寸：保持宽高比，夹在 1..2560 内（素材分辨率上限，避免一次误拖生成巨图）。
 *
 * 修复（HoroSmith 2026-12-07，2.1.1）：旧实现直接对入参 `Math.round(width)`。
 * 素材元数据没量出来（`width/height` 为 `undefined`）或输入框传出边缘值时，
 * `Math.round(NaN) = NaN` 会一路传进 `canvas.width = NaN`（浏览器把画布设成 0×0），
 * `toBlob` 输出一张 0×0 的坏 PNG —— 真机表现就是「分辨率变成 0×0、变成纯色、画布上不显示」。
 * 现在所有入参先过一遍有限性检查，非有限值按 1px 兜底，返回值保证是正整数。
 */
export function scaledSize(
  width: number,
  height: number,
  factor: number,
  limits: { min?: number; max?: number; maxPixels?: number } = {},
): { width: number; height: number } {
  const min = Math.max(1, limits.min ?? 1);
  const max = Math.max(min, limits.max ?? 2560);
  const maxPixels = limits.maxPixels ?? 4096 * 4096;
  const safeSide = (value: number): number => {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? Math.max(min, Math.round(numeric)) : min;
  };
  const safeWidth = safeSide(width);
  const safeHeight = safeSide(height);
  const ratio = Number.isFinite(factor) && factor > 0 ? factor : 1;
  let nextWidth = Math.max(min, Math.min(max, Math.round(safeWidth * ratio)));
  let nextHeight = Math.max(min, Math.min(max, Math.round(safeHeight * ratio)));
  // 宽高比严格保持：用较长边推短边，避免 1px 抖动累积。
  if (nextWidth / nextHeight > safeWidth / safeHeight) {
    nextWidth = Math.max(min, Math.round(nextHeight * (safeWidth / safeHeight)));
  } else {
    nextHeight = Math.max(min, Math.round(nextWidth * (safeHeight / safeWidth)));
  }
  while (nextWidth * nextHeight > maxPixels && nextWidth > min && nextHeight > min) {
    nextWidth = Math.max(min, Math.round(nextWidth * 0.9));
    nextHeight = Math.max(min, Math.round(nextHeight * 0.9));
  }
  // 兜底：任何一步算出非有限值都回落到最小边，绝不把 NaN/0 交给 canvas。
  return {
    width: Number.isFinite(nextWidth) && nextWidth >= min ? Math.round(nextWidth) : min,
    height: Number.isFinite(nextHeight) && nextHeight >= min ? Math.round(nextHeight) : min,
  };
}
