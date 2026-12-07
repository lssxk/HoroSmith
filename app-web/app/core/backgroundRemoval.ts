/**
 * 新增文件（HoroSmith 2026-12-05，dev.5）：「把图片背景扣成透明」的纯计算层。
 *
 * 为什么单独一层：手机上要实时预览抠图效果，编辑器的 Dialog 只负责画布与交互，
 * 像素算法放在这里，才能被 vitest 直接覆盖（jsdom 没有 canvas）。
 *
 * 算法：
 *  1. 从图片四条边的像素估计背景色（按 16 级量化取众数，避免边缘噪点干扰）；
 *  2. 「只删边缘」模式从四边做一次 BFS，只清理与画布边缘连通的背景；
 *     「全局同色」模式不连通判断，所有接近背景色的像素都参与；
 *  3. 透明化不是硬阈值，而是按颜色距离做 alpha 渐变：
 *     距离 ≤ 容差 35% 完全透明，35%~100% 线性过渡，> 容差保持原样。
 *     这样 PNG 的抗锯齿边缘不会出现一圈白边。
 *
 * 结果只改 alpha，不改 RGB，导出 PNG 后就是真正的透明底。
 */

export interface PixelBuffer {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export type BackgroundRemovalMode = "edge" | "global";

export interface BackgroundRemovalOptions {
  /** 0-100，越大删得越多。默认 28。 */
  tolerance?: number;
  /** edge = 只删除与边缘相连的区域；global = 删除所有接近背景色的像素。 */
  mode?: BackgroundRemovalMode;
  /** 手动指定背景色；不传则自动从边缘采样。 */
  backgroundColor?: Rgb;
}

export interface BackgroundRemovalResult {
  /** 处理后的像素（新数组，不修改入参）。 */
  data: Uint8ClampedArray;
  width: number;
  height: number;
  backgroundColor: Rgb;
  /** 被清零的像素数。 */
  removed: number;
  /** 处理后完全不透明的像素数。 */
  opaque: number;
  /** 去掉的像素占比 0-1（相对原图不透明像素）。 */
  removedRatio: number;
}

const MAX_DISTANCE = Math.sqrt(3) * 255;

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function colorDistance(left: Rgb, right: Rgb): number {
  const dr = left.r - right.r;
  const dg = left.g - right.g;
  const db = left.b - right.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const part = (value: number) => Math.round(clampNumber(value, 0, 255)).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

export function hexToRgb(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!match) return null;
  return {
    r: Number.parseInt(match[1]!, 16),
    g: Number.parseInt(match[2]!, 16),
    b: Number.parseInt(match[3]!, 16),
  };
}

/**
 * 从四条边的像素估计背景色。
 * 取量化后的众数，而不是简单平均：照片角落有一点阴影时众数更稳。
 */
export function estimateBackgroundColor(pixels: PixelBuffer): Rgb {
  const { data, width, height } = pixels;
  if (width <= 0 || height <= 0) return { r: 255, g: 255, b: 255 };
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
  const collect = (x: number, y: number) => {
    const index = (y * width + x) * 4;
    const alpha = data[index + 3] ?? 0;
    if (alpha < 32) return; // 已经是透明的不参与估计
    const r = data[index]!;
    const g = data[index + 1]!;
    const b = data[index + 2]!;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.count += 1;
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
    } else {
      buckets.set(key, { count: 1, r, g, b });
    }
  };
  for (let x = 0; x < width; x += 1) {
    collect(x, 0);
    if (height > 1) collect(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    collect(0, y);
    if (width > 1) collect(width - 1, y);
  }
  let best: { count: number; r: number; g: number; b: number } | null = null;
  for (const bucket of buckets.values()) {
    if (!best || bucket.count > best.count) best = bucket;
  }
  if (!best || best.count === 0) return { r: 255, g: 255, b: 255 };
  return { r: best.r / best.count, g: best.g / best.count, b: best.b / best.count };
}

/** 像素是否已经是透明的（alpha < 8）。 */
export function isPixelTransparent(pixels: PixelBuffer, x: number, y: number): boolean {
  const index = (y * pixels.width + x) * 4 + 3;
  return (pixels.data[index] ?? 0) < 8;
}

/** 从 canvas 点击位置读到背景色。x/y 为像素坐标；越界返回 null。 */
export function samplePixelColor(pixels: PixelBuffer, x: number, y: number): Rgb | null {
  if (x < 0 || y < 0 || x >= pixels.width || y >= pixels.height) return null;
  const index = (y * pixels.width + x) * 4;
  const alpha = pixels.data[index + 3] ?? 0;
  if (alpha === 0) return null;
  return { r: pixels.data[index]!, g: pixels.data[index + 1]!, b: pixels.data[index + 2]! };
}

/**
 * 计算透明化后的像素。
 * 入参不会被修改；调用方应传入已经缩放到可处理尺寸的像素（手机上建议 ≤ 1200px）。
 */
export function removeBackground(pixels: PixelBuffer, options: BackgroundRemovalOptions = {}): BackgroundRemovalResult {
  const { width, height, data } = pixels;
  const tolerance = clampNumber(options.tolerance ?? 28, 0, 100);
  const mode: BackgroundRemovalMode = options.mode === "global" ? "global" : "edge";
  const background = options.backgroundColor
    ? { ...options.backgroundColor }
    : estimateBackgroundColor(pixels);
  const output = new Uint8ClampedArray(data);
  const total = width * height;
  if (total === 0) {
    return { data: output, width, height, backgroundColor: background, removed: 0, opaque: 0, removedRatio: 0 };
  }

  const threshold = (tolerance / 100) * MAX_DISTANCE;
  const inner = threshold * 0.35;
  const transition = Math.max(threshold - inner, 1e-6);

  const mask = mode === "edge" ? new Uint8Array(total) : null;
  if (mask) {
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    const push = (index: number) => {
      if (mask[index]) return;
      const offset = index * 4;
      const alpha = data[offset + 3] ?? 0;
      if (alpha === 0) return;
      const distance = colorDistance(
        { r: data[offset]!, g: data[offset + 1]!, b: data[offset + 2]! },
        background,
      );
      if (distance > threshold) return;
      mask[index] = 1;
      queue[tail] = index;
      tail += 1;
    };
    for (let x = 0; x < width; x += 1) {
      push(x);
      if (height > 1) push((height - 1) * width + x);
    }
    for (let y = 1; y < height - 1; y += 1) {
      push(y * width);
      if (width > 1) push(y * width + width - 1);
    }
    while (head < tail) {
      const index = queue[head]!;
      head += 1;
      const x = index % width;
      const y = (index - x) / width;
      if (x > 0) push(index - 1);
      if (x + 1 < width) push(index + 1);
      if (y > 0) push(index - width);
      if (y + 1 < height) push(index + width);
    }
  }

  let removed = 0;
  let opaque = 0;
  let visibleBefore = 0;
  for (let index = 0; index < total; index += 1) {
    const offset = index * 4;
    const originalAlpha = data[offset + 3] ?? 0;
    if (originalAlpha > 0) visibleBefore += 1;
    if (originalAlpha === 0) continue;
    if (mask && !mask[index]) {
      if (originalAlpha > 250) opaque += 1;
      continue;
    }
    const distance = colorDistance(
      { r: data[offset]!, g: data[offset + 1]!, b: data[offset + 2]! },
      background,
    );
    if (distance > threshold) {
      if (originalAlpha > 250) opaque += 1;
      continue;
    }
    let ratio = 0;
    if (distance > inner) ratio = (distance - inner) / transition;
    const nextAlpha = Math.round(originalAlpha * clampNumber(ratio, 0, 1));
    output[offset + 3] = nextAlpha;
    if (nextAlpha === 0) removed += 1;
    else if (nextAlpha > 250) opaque += 1;
  }

  return {
    data: output,
    width,
    height,
    backgroundColor: background,
    removed,
    opaque,
    removedRatio: visibleBefore === 0 ? 0 : removed / visibleBefore,
  };
}
