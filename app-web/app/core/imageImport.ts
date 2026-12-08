/**
 * 新增文件（HoroSmith 2026-12-08，2.1.1 修复）：位图素材的尺寸测量与「非 PNG → PNG」转码。
 *
 * 真机反馈：从手机导入 `.jpg` 之后，属性面板提示尺寸读不出来（「当前尺寸未知」），
 * 点缩放直接报「像素尺寸未知，无法缩放」。根因有两层，都在这里收口：
 *
 * 1. **量尺寸**：`core/projectIO.ts` 的 `imageMetadata` 只对 `.png` 调 `createImageBitmap`，
 *    JPG / WebP / GIF / BMP 一律返回空尺寸 —— 组件按 0×0 落点，缩放也没法规划；
 * 2. **写进 bin**：表盘格式**只认 PNG**（`core/validation.ts` 报「图片资源必须使用 PNG」，
 *    编译器 `decodePng` 也只接受 PNG 签名）。所以 JPG 就算量出了尺寸，导出仍会被拦住，
 *    旧版「缺少图片」修复还会把它换成一张 64×64 占位图 —— 用户看到的图根本没进表盘。
 *
 * 因此导入时统一解码一次：能量尺寸；内容不是 PNG 的按原像素转成 PNG（路径改成 `.png`），
 * 之后缩放 / 导出 / 重新打开工程走的都是同一条 PNG 链路。
 * 超过 `MAX_RASTER_SIDE` 的巨图等比缩到上限内（464×464 的画布上再大的像素永远用不到），
 * 并把「原尺寸 → 新尺寸」如实返回给界面，由调用方提示用户，不静默改数据。
 *
 * 环境约束：只有 WebView（`createImageBitmap` + canvas）才能转码；没有这两样时返回 null，
 * 调用方保留原文件（并如实提示），绝不把坏图塞进工程。
 */
import { normalizePath, type ProjectAsset } from "./model";

/** 导入链路认得的位图扩展名（这些格式都可以解码后转成 PNG）。 */
export const RASTER_IMAGE_EXTENSION = /\.(png|jpe?g|webp|gif|bmp)$/i;

/** 单张位图导入时允许的最大边长；超过就等比缩小（表盘画布最大几百像素）。 */
export const MAX_RASTER_SIDE = 4096;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export interface RasterSize {
  width: number;
  height: number;
}

export interface RasterPngResult extends RasterSize {
  blob: Blob;
  /** 原始像素尺寸（用于提示「已从 x×y 缩到 w×h」）。 */
  sourceWidth: number;
  sourceHeight: number;
  /** 是否因为超过 `MAX_RASTER_SIDE` 被等比缩小。 */
  scaled: boolean;
}

/** 位图解码/画布的最小抽象：默认用浏览器实现，单测可以注入假实现（jsdom 没有 canvas）。 */
export interface RasterDecodeDeps {
  decodeBitmap?: (blob: Blob) => Promise<RasterBitmapLike | null>;
  createCanvas?: () => HTMLCanvasElement | null;
}

export interface RasterBitmapLike {
  width: number;
  height: number;
  close?: () => void;
}

export function isRasterImagePath(path: string): boolean {
  return RASTER_IMAGE_EXTENSION.test(normalizePath(path));
}

/** `a/b.JPG` → `a/b.png`；已经是 `.png` 或没有扩展名时按「换掉最后一段扩展名」处理。 */
export function pngPathFor(path: string): string {
  const normalized = normalizePath(path);
  if (/\.png$/i.test(normalized)) return normalized;
  const slash = normalized.lastIndexOf("/");
  const dot = normalized.lastIndexOf(".");
  const stem = dot > slash + 1 ? normalized.slice(0, dot) : normalized;
  return `${stem}.png`;
}

/** 在被占用的路径里给 `path` 找一个不冲突的 `.png` 名字（`logo.jpg` → `logo.png` / `logo_2.png`）。 */
export function uniquePngPath(taken: ReadonlySet<string>, path: string): string {
  const base = pngPathFor(path);
  if (!taken.has(base)) return base;
  const slash = base.lastIndexOf("/");
  const directory = slash >= 0 ? base.slice(0, slash + 1) : "";
  const fileName = base.slice(directory.length);
  const stem = fileName.slice(0, fileName.length - ".png".length);
  let index = 2;
  while (taken.has(`${directory}${stem}_${index}.png`)) index += 1;
  return `${directory}${stem}_${index}.png`;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  return bytes.length >= PNG_SIGNATURE.length
    && PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}

/** 按文件头判断内容是不是 PNG（扩展名可能被改过，不能只看后缀）。 */
export async function isPngBlob(blob: Blob): Promise<boolean> {
  try {
    return hasPngSignature(new Uint8Array(await blob.slice(0, PNG_SIGNATURE.length).arrayBuffer()));
  } catch {
    return false;
  }
}

async function defaultDecodeBitmap(blob: Blob): Promise<RasterBitmapLike | null> {
  if (typeof createImageBitmap !== "function") return null;
  return createImageBitmap(blob);
}

function defaultCreateCanvas(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  try {
    return document.createElement("canvas");
  } catch {
    return null;
  }
}

/** 只量尺寸（不重编码）：量不出来返回 null。 */
export async function decodeRasterSize(blob: Blob, deps: RasterDecodeDeps = {}): Promise<RasterSize | null> {
  const decode = deps.decodeBitmap ?? defaultDecodeBitmap;
  let bitmap: RasterBitmapLike | null = null;
  try {
    bitmap = await decode(blob);
  } catch {
    return null;
  }
  if (!bitmap) return null;
  const size = { width: Math.round(bitmap.width), height: Math.round(bitmap.height) };
  bitmap.close?.();
  return size.width > 0 && size.height > 0 ? size : null;
}

/**
 * 把任意可解码的位图重编码成 PNG。
 * 解不出来（坏图 / 环境没有 createImageBitmap / 画布不可用）返回 null，由调用方保留原文件。
 */
export async function rasterToPng(blob: Blob, deps: RasterDecodeDeps = {}): Promise<RasterPngResult | null> {
  const decode = deps.decodeBitmap ?? defaultDecodeBitmap;
  const canvasOf = deps.createCanvas ?? defaultCreateCanvas;

  let bitmap: RasterBitmapLike | null = null;
  try {
    bitmap = await decode(blob);
  } catch {
    return null;
  }
  if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0) {
    bitmap?.close?.();
    return null;
  }

  const sourceWidth = Math.round(bitmap.width);
  const sourceHeight = Math.round(bitmap.height);
  const scale = Math.min(1, MAX_RASTER_SIDE / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = canvasOf();
  if (!canvas) {
    bitmap.close?.();
    return null;
  }
  try {
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close?.();
      return null;
    }
    context.clearRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap as unknown as CanvasImageSource, 0, 0, width, height);
    bitmap.close?.();
    const png = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), "image/png");
    });
    if (!png || png.size <= 0) return null;
    return { blob: png, width, height, sourceWidth, sourceHeight, scaled: width !== sourceWidth || height !== sourceHeight };
  } catch {
    bitmap.close?.();
    return null;
  }
}

export interface ConvertedRasterAsset {
  asset: ProjectAsset;
  downscaled?: RasterPngResult;
}

/** 把一个位图素材转成 PNG 素材（路径改成 `.png`；重名由调用方再避让）。 */
export async function convertRasterAssetToPng(
  asset: ProjectAsset,
  deps: RasterDecodeDeps = {},
): Promise<ConvertedRasterAsset | null> {
  const png = await rasterToPng(asset.blob, deps);
  if (!png) return null;
  return {
    asset: {
      ...asset,
      path: pngPathFor(asset.path),
      blob: png.blob,
      url: URL.createObjectURL(png.blob),
      width: png.width,
      height: png.height,
      imageMetadataLoaded: true,
      previewBlob: undefined,
    },
    downscaled: png.scaled ? png : undefined,
  };
}
