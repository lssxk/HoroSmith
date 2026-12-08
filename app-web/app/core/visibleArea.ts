/**
 * 新增文件（HoroSmith 2026-12-07，2.1.1）：把表盘壁纸裁到设备可视区域。
 *
 * 真机反馈：导出的表盘装到手表后，**长按进入编辑的瞬间会闪一下方形界面**。
 * 原因是制作表盘时铺了一张 464×464 的方形壁纸（四角不透明），手表进入编辑态时会用
 * 原始壁纸铺一个方形预览；而 O62 是圆形屏（`devices/O62.json` + `overrides.ts`：
 * 464×464、cornerRadius 232），可视区域之外本来就不该有像素。
 *
 * 修复口径：
 *  1. 只处理**整块盖住画布**的图片（壁纸），且该素材没有别的用途（图标 / 进度图 / 图集帧）；
 *  2. 按可视区域（圆角矩形，半径 = 设备 cornerRadius，夹到画布一半）裁切 + 圆角外透明；
 *  3. 输出尺寸 = 画布尺寸，Layout 坐标改回与画布对齐的位置；
 *  4. 已经处理过的素材（四角本来就透明）直接跳过，保证重复导出幂等。
 *
 * 边界：只在 `document` / `canvas` 可用时执行（单元测试与 Node 环境下安全跳过）。
 * 不改任何格式字段，只改图片像素与 Layout 的 x/y —— 与「素材尺寸 = 像素尺寸」的口径一致。
 */
import { getDeviceDefinition } from "../device-definition";
import type { ProjectAsset, WatchfaceProject } from "./model";

export interface VisibleArea {
  width: number;
  height: number;
  /** 圆角半径（设备像素）；圆形屏时等于短边的一半。 */
  cornerRadius: number;
}

export interface WallpaperCropRequest extends VisibleArea {
  /** 从原图里取哪一块（原图像素坐标）。 */
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
  /**
   * 修改（HoroSmith 2026-12-07，2.1.1 修订）：圆角蒙版半径。
   * 只有「裁完之后正好等于整块画布可视区域」时才该传设备的 cornerRadius；
   * 局部裁切（图片只露出一部分）绝不能蒙版，否则会把画面里那块矩形区域的四个角吃掉。
   * 省略时沿用旧行为 = 用 `cornerRadius`（壁纸口径）。
   */
  maskRadius?: number;
}

/** 当前设备的可视区域（尺寸取画布，圆角半径取机型定义）。 */
export function visibleAreaOf(project: Pick<WatchfaceProject, "canvas" | "device">): VisibleArea {
  const width = Math.max(1, Math.round(project.canvas.width));
  const height = Math.max(1, Math.round(project.canvas.height));
  const defined = getDeviceDefinition(project.device).display.cornerRadius;
  const cornerRadius = Math.max(0, Math.min(Math.round(defined), Math.floor(Math.min(width, height) / 2)));
  return { width, height, cornerRadius };
}

/**
 * 生成「可视区域内可见、区域外透明」的 PNG。
 * 返回 null 表示：浏览器能力不足（没有 canvas / createImageBitmap）、或素材四角本来就透明（已处理过）。
 */
export async function cropToVisibleArea(blob: Blob, request: WallpaperCropRequest): Promise<Blob | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null;
  const width = Math.max(1, Math.round(request.width));
  const height = Math.max(1, Math.round(request.height));
  const sourceX = Math.max(0, Math.round(request.sourceX));
  const sourceY = Math.max(0, Math.round(request.sourceY));
  const sourceWidth = Math.max(1, Math.round(request.sourceWidth));
  const sourceHeight = Math.max(1, Math.round(request.sourceHeight));
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.clearRect(0, 0, width, height);
    context.drawImage(
      bitmap,
      sourceX,
      sourceY,
      Math.min(sourceWidth, Math.max(1, bitmap.width - sourceX)),
      Math.min(sourceHeight, Math.max(1, bitmap.height - sourceY)),
      0,
      0,
      width,
      height,
    );

    // 圆角蒙版只对「整块盖住画布可视区域」的壁纸生效（maskRadius 缺省 = 旧口径 cornerRadius）。
    const maskRadius = request.maskRadius === undefined ? request.cornerRadius : request.maskRadius;
    if (maskRadius > 0) {
      // 已经裁过（四角全透明）就不重复编码，避免每次导出都改素材字节。
      if (isCornerTransparent(context, width, height)) return null;

      // 圆角矩形蒙版：destination-in 保留形状内的像素，形状外变透明。
      const radius = Math.max(0, Math.min(Math.round(maskRadius), Math.floor(Math.min(width, height) / 2)));
      context.globalCompositeOperation = "destination-in";
      context.fillStyle = "#ffffff";
      traceRoundedRect(context, 0, 0, width, height, radius);
      context.fill();
      context.globalCompositeOperation = "source-over";
    }

    const masked = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return masked && masked.size > 0 ? masked : null;
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
  }
}

function isCornerTransparent(context: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    const corners: Array<[number, number]> = [
      [0, 0],
      [width - 1, 0],
      [0, height - 1],
      [width - 1, height - 1],
    ];
    return corners.every(([x, y]) => context.getImageData(x, y, 1, 1).data[3] === 0);
  } catch {
    return false;
  }
}

/** 手写圆角矩形路径（老 WebView 没有 `ctx.roundRect`）。 */
function traceRoundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.floor(Math.min(width, height) / 2)));
  context.beginPath();
  if (r <= 0) {
    context.rect(x, y, width, height);
    context.closePath();
    return;
  }
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

/**
 * 修改（HoroSmith 2026-12-07，2.1.1 修订）：按**当前像素**裁切素材。
 *
 * `croppedWallpaperAsset` 优先从 `originalBlob`（缩放前的原图）裁，是为了让壁纸保持原始清晰度；
 * 但「把超出画布的部分裁掉」这条修复必须按当前素材的像素坐标裁 —— 否则用户先缩放过、
 * 再被裁时，sourceXY 是按当前尺寸算的，却拿去裁原始大图，画面会整体错位。
 */
export async function croppedAssetPixels(asset: ProjectAsset, request: WallpaperCropRequest): Promise<ProjectAsset | null> {
  const blob = await cropToVisibleArea(asset.blob, request);
  if (!blob) return null;
  return {
    ...asset,
    blob,
    url: URL.createObjectURL(blob),
    width: request.width,
    height: request.height,
    imageMetadataLoaded: true,
    lastModified: Date.now(),
    previewBlob: undefined,
  };
}

/**
 * 生成裁切后的新素材（保持原路径，其它字段照抄）。
 * `sourceBlob` 优先用原始素材（缩放前的原图），这样壁纸被缩放过也能按原始分辨率裁。
 */
export async function croppedWallpaperAsset(
  asset: ProjectAsset,
  request: WallpaperCropRequest,
): Promise<ProjectAsset | null> {
  const blob = await cropToVisibleArea(asset.originalBlob ?? asset.blob, request);
  if (!blob) return null;
  return {
    ...asset,
    blob,
    url: URL.createObjectURL(blob),
    width: request.width,
    height: request.height,
    imageMetadataLoaded: true,
    lastModified: Date.now(),
    previewBlob: undefined,
  };
}
