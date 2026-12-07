/**
 * TTF/OTF → 数字图集（新增：HoroSmith 2026-12-09，dev.11）
 *
 * 用户在「所需图集」里点「用字体生成」，选一个 .ttf/.otf、挑颜色和字号，
 * 这里把 0-9（可带负号、小数点）栅格化成**一组同尺寸、同基线**的透明 PNG，
 * 交给调用方写进工程并装进 ImageArray。
 *
 * 规格依据 docs/format/font-atlas-spec.md §1.2（两端共用的行盒公式）：
 *
 *   ascent_px  = ceil(ascent)              descent_px = ceil(descent)
 *   frame_h    = pad_top + ascent_px + descent_px + pad_bottom
 *   baseline_y = pad_top + ascent_px
 *   frame_w    = pad_left + ceil(max(advance) + spacing) + pad_right
 *
 * 和 Python `vfc font` 的差别（已在文档写清）：浏览器侧用 `measureText()` 拿到的
 * 是已经缩放好的像素度量（`fontBoundingBoxAscent/Descent` ≈ hhea 行盒），所以不需要
 * 自己读 sfnt 的 unitsPerEm；字形在帧内按 **advance 居中**（等宽数字间距均匀），
 * 不再叠 lsb 偏移 —— 两端不要求逐像素一致，只要求帧尺寸/基线一致。
 *
 * 为什么不在 JS 里自己解析 TTF 轮廓：浏览器有现成的字体引擎（TTF/OTF/CFF/变体都能栅格化），
 * 自己实现既没必要也容易和真机渲染不一致。
 */

export interface AtlasMetrics {
  /** 行盒上沿到基线（px，正数）。 */
  ascent: number;
  /** 基线到下沿（px，正数）。 */
  descent: number;
  /** 每个字符的 advance（px），顺序与 chars 一致。 */
  advances: number[];
}

export interface AtlasFramePlan {
  frameWidth: number;
  frameHeight: number;
  /** 帧内基线 y（从帧顶算）。 */
  baseline: number;
  chars: string[];
}

export interface AtlasFrameOptions {
  padTop?: number;
  padBottom?: number;
  padLeft?: number;
  padRight?: number;
  spacing?: number;
}

function safeInt(value: number | undefined, fallback = 0): number {
  if (!Number.isFinite(value ?? NaN)) return fallback;
  return Math.max(0, Math.round(value as number));
}

/**
 * 纯几何：由字体度量推导帧尺寸与基线。**同一个图集只算一次**，
 * 绝不做逐帧紧裁（紧裁会让基线随字形漂移，设备上数字会上下跳）。
 */
export function planDigitAtlas(
  chars: readonly string[],
  metrics: AtlasMetrics,
  options: AtlasFrameOptions = {},
): AtlasFramePlan {
  if (chars.length === 0) throw new Error("没有要生成的字符");
  const ascent = Math.ceil(Math.max(0, metrics.ascent));
  const descent = Math.ceil(Math.max(0, metrics.descent));
  const padTop = safeInt(options.padTop);
  const padBottom = safeInt(options.padBottom);
  const padLeft = safeInt(options.padLeft);
  const padRight = safeInt(options.padRight);
  const spacing = safeInt(options.spacing);
  const frameHeight = Math.max(1, padTop + ascent + descent + padBottom);
  const widest = metrics.advances.reduce((max, advance) => Math.max(max, Number.isFinite(advance) ? advance : 0), 0);
  const frameWidth = Math.max(1, padLeft + Math.ceil(widest + spacing) + padRight);
  return {
    frameWidth,
    frameHeight,
    baseline: padTop + ascent,
    chars: [...chars],
  };
}

/** 12 帧 / 11 帧 / 10 帧对应的字符集（帧序见 docs/format/font-atlas-spec.md §2）。 */
export function atlasChars(frameCount = 12): string[] {
  const count = Math.min(12, Math.max(10, Math.round(frameCount)));
  const chars = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
  if (count >= 11) chars.push("-");
  if (count >= 12) chars.push(".");
  return chars;
}

/** 由画布短边推默认字号（profile 的 large_time ratio 0.1552，见 profiles/devices.json）。 */
export function defaultAtlasFontSize(shortSide: number): number {
  const side = Number.isFinite(shortSide) && shortSide > 0 ? shortSide : 464;
  return Math.max(12, Math.min(240, Math.round(side * 0.1552)));
}

type Canvas2D = {
  font: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  measureText: (text: string) => TextMetrics;
  fillText: (text: string, x: number, y: number) => void;
  clearRect: (x: number, y: number, w: number, h: number) => void;
};

type CanvasLike = {
  width: number;
  height: number;
  getContext: (type: "2d") => Canvas2D | null;
  toBlob: (callback: (blob: Blob | null) => void, type?: string) => void;
};

function createCanvas(width: number, height: number): CanvasLike {
  if (typeof document === "undefined") throw new Error("当前环境没有 canvas，无法生成字体图集");
  const canvas = document.createElement("canvas") as unknown as CanvasLike;
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function canvasToBytes(canvas: CanvasLike): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("生成 PNG 失败");
  return new Uint8Array(await blob.arrayBuffer());
}

/** 字体族名按字节内容哈希，避免同名字体互相顶掉。 */
export function fontFamilyName(fontBytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  const step = Math.max(1, Math.floor(fontBytes.length / 4096));
  for (let index = 0; index < fontBytes.length; index += step) {
    hash ^= fontBytes[index]!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `vela-face-atlas-${hash.toString(36)}-${fontBytes.length.toString(36)}`;
}

export interface FontAtlasRenderOptions extends AtlasFrameOptions {
  /** 字号的像素值（em 像素，不是帧高）。 */
  size: number;
  /** 自定义颜色，任意 CSS 颜色（默认透明白字 #ffffff）。 */
  color?: string;
  weight?: string;
  /** 帧数：10（0-9）/ 11（+负号）/ 12（+负号+小数点）。 */
  frameCount?: number;
  /** 覆盖字符集（默认按 frameCount）；顺序即帧序。 */
  chars?: string[];
  family?: string;
}

export interface RenderedAtlas {
  chars: string[];
  plan: AtlasFramePlan;
  /** PNG 字节，顺序与 chars 一致。 */
  frames: Uint8Array[];
  family: string;
  size: number;
  color: string;
}

function metricsOf(context: Canvas2D, chars: readonly string[]): AtlasMetrics {
  let ascent = 0;
  let descent = 0;
  const advances: number[] = [];
  for (const char of chars) {
    const metrics = context.measureText(char);
    advances.push(metrics.width);
    const ascentPx = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent ?? 0;
    const descentPx = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent ?? 0;
    ascent = Math.max(ascent, ascentPx);
    descent = Math.max(descent, descentPx);
  }
  return { ascent, descent, advances };
}

/**
 * 把字体的字符集栅格化成同尺寸 PNG 帧。
 *
 * 失败会抛中文错误（字体解析失败、字体里没有数字字形、当前环境不支持 canvas 等），
 * 调用方直接把消息摆到界面上即可。
 */
export async function rasterizeDigitAtlas(
  fontBytes: Uint8Array,
  options: FontAtlasRenderOptions,
): Promise<RenderedAtlas> {
  if (typeof document === "undefined" || typeof FontFace === "undefined") {
    throw new Error("当前环境不支持 FontFace，无法把字体栅格化成图集");
  }
  if (fontBytes.length === 0) throw new Error("字体文件是空的");
  const size = Math.max(8, Math.round(options.size));
  const color = options.color?.trim() || "#ffffff";
  const weight = options.weight ?? "400";
  const chars = options.chars ?? atlasChars(options.frameCount ?? 12);
  const family = options.family ?? fontFamilyName(fontBytes);

  const buffer = fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength) as ArrayBuffer;
  const face = new FontFace(family, buffer);
  try {
    await face.load();
  } catch (error) {
    throw new Error(`字体解析失败：${error instanceof Error ? error.message : "无法识别的字体文件"}`);
  }
  document.fonts.add(face);

  const measureCanvas = createCanvas(8, 8);
  const measureContext = measureCanvas.getContext("2d");
  if (!measureContext) throw new Error("当前环境不支持 Canvas 2D");
  const fontSpec = `${weight} ${size}px "${family}"`;
  measureContext.font = fontSpec;
  const metrics = metricsOf(measureContext, chars);
  if (metrics.advances.every((advance) => advance <= 0)) {
    throw new Error("这个字体里没有数字字形（0-9），换一个字体试试");
  }
  const plan = planDigitAtlas(chars, metrics, options);

  const frames: Uint8Array[] = [];
  for (const char of plan.chars) {
    const canvas = createCanvas(plan.frameWidth, plan.frameHeight);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境不支持 Canvas 2D");
    context.clearRect(0, 0, plan.frameWidth, plan.frameHeight);
    context.font = fontSpec;
    context.fillStyle = color;
    // 按 advance 居中：等宽数字在帧里左右留白一致；基线用同一值，保证上下不跳。
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    context.fillText(char, plan.frameWidth / 2, plan.baseline);
    frames.push(await canvasToBytes(canvas));
  }

  return { chars: plan.chars, plan, frames, family, size, color };
}
