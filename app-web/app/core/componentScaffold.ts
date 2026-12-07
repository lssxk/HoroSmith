/**
 * 新增文件（HoroSmith 2026-12-05，dev.5）：给「本来就需要一张图」的组件自动准备素材。
 *
 * 手机用户反馈：进度环 / 进度条 / 指针添加后只显示「进度图片未设置」，
 * 但界面上没有任何地方告诉他要去哪加图集。格式要求 `ref` 指向 Image，
 * 所以这里直接生成一张尺寸与几何匹配的白色素材并绑定，组件立刻可见；
 * 想换图时在属性面板替换即可。
 *
 * 这里只做纯计算 + 生成 PNG 字节（canvas），不碰 zustand，方便测试。
 */
import type { Attributes, ProjectAsset, WatchfaceProject } from "./model";
import { atlasChars } from "./fontAtlas";
import { createProjectAssetFromBytes } from "./projectIO";

function attrNumber(attrs: Attributes | undefined, key: string, fallback = 0): number {
  const value = Number(attrs?.[key]);
  return Number.isFinite(value) ? value : fallback;
}

/** 与 ProgressRenderer 的 viewBox 计算保持一致，避免生成图被裁掉。 */
export function progressGeometry(attrs: Attributes, arc: boolean): { width: number; height: number } {
  const barWidth = Math.max(0, attrNumber(attrs, "barWidth"));
  if (arc) {
    return {
      width: Math.max(1, Math.round(attrNumber(attrs, "pivotX") + attrNumber(attrs, "barRadius") + barWidth)),
      height: Math.max(1, Math.round(attrNumber(attrs, "pivotY") + attrNumber(attrs, "barRadius") + barWidth)),
    };
  }
  return {
    width: Math.max(1, Math.round(attrNumber(attrs, "endX") + barWidth)),
    height: Math.max(1, Math.round(Math.max(attrNumber(attrs, "startY"), attrNumber(attrs, "endY")) + barWidth)),
  };
}

/** 默认指针素材：细长竖条，轴点放在底部中心。 */
export function pointerGeometry(): { width: number; height: number; pivotX: number; pivotY: number } {
  return { width: 12, height: 140, pivotX: 6, pivotY: 140 };
}

/** 给生成素材找一个不撞车的路径：`generated/progress_bar.png` → `_2` → `_3`。 */
export function uniqueAssetPath(project: WatchfaceProject, desiredPath: string): string {
  const normalized = desiredPath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!project.assets[normalized]) return normalized;
  const slash = normalized.lastIndexOf("/");
  const directory = slash >= 0 ? normalized.slice(0, slash + 1) : "";
  const fileName = normalized.slice(directory.length);
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = dot > 0 ? fileName.slice(dot) : "";
  let index = 2;
  while (project.assets[`${directory}${stem}_${index}${extension}`]) index += 1;
  return `${directory}${stem}_${index}${extension}`;
}

/**
 * 新增（HoroSmith 2026-12-09，dev.11）：给整套生成素材找一个不撞车的目录。
 *
 * 为什么不像单张图那样加 `_2` 后缀：图集帧的文件名要能被「按文件名匹配数字」读懂，
 * `0_2.png` 里有两个数字、`9_3.png` 会被读成 3。整套挪到一个新目录就永远不会歧义。
 */
export function uniqueAssetFolder(project: WatchfaceProject, base: string): string {
  const folder = base.replace(/\/+$/, "");
  const taken = (candidate: string) => Object.keys(project.assets).some((path) => path.startsWith(`${candidate}/`));
  if (!taken(folder)) return folder;
  let index = 2;
  while (taken(`${folder}-${index}`)) index += 1;
  return `${folder}-${index}`;
}

/** 数字感知排序：`frame2` 排在 `frame10` 前面。 */
export function compareAssetNames(left: string, right: string): number {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
}

/** 图集子项按文件名自然排序，避免用户选图顺序不可控。 */
export function sortPathsNaturally(paths: readonly string[]): string[] {
  return [...paths].sort((left, right) => {
    const leftName = left.split("/").at(-1) ?? left;
    const rightName = right.split("/").at(-1) ?? right;
    return compareAssetNames(leftName, rightName);
  });
}

export function imageArrayChildren(paths: readonly string[]): Attributes[] {
  return paths.map((path) => ({ src: path }));
}

type CanvasLike = {
  width: number;
  height: number;
  getContext: (type: "2d") => CanvasRenderingContext2D | null;
  toBlob: (callback: (blob: Blob | null) => void, type?: string) => void;
};

function createCanvas(width: number, height: number): CanvasLike {
  if (typeof document === "undefined") throw new Error("当前环境没有 canvas，无法生成素材");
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

export async function createSolidPngBytes(width: number, height: number, color = "#ffffff"): Promise<Uint8Array> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const canvas = createCanvas(w, h);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前环境不支持 Canvas 2D");
  context.fillStyle = color;
  context.fillRect(0, 0, w, h);
  return canvasToBytes(canvas);
}

export async function createRoundedPngBytes(
  width: number,
  height: number,
  color = "#ffffff",
  radius = Math.min(width, height) / 2,
): Promise<Uint8Array> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const canvas = createCanvas(w, h);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前环境不支持 Canvas 2D");
  context.fillStyle = color;
  const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
  context.beginPath();
  context.moveTo(r, 0);
  context.lineTo(w - r, 0);
  context.quadraticCurveTo(w, 0, w, r);
  context.lineTo(w, h - r);
  context.quadraticCurveTo(w, h, w - r, h);
  context.lineTo(r, h);
  context.quadraticCurveTo(0, h, 0, h - r);
  context.lineTo(0, r);
  context.quadraticCurveTo(0, 0, r, 0);
  context.closePath();
  context.fill();
  return canvasToBytes(canvas);
}

export async function createProgressAsset(
  project: WatchfaceProject,
  attrs: Attributes,
  arc: boolean,
  color = "#ffffff",
): Promise<ProjectAsset> {
  const geometry = progressGeometry(attrs, arc);
  const path = uniqueAssetPath(project, "generated/progress_bar.png");
  const bytes = await createSolidPngBytes(geometry.width, geometry.height, color);
  return createProjectAssetFromBytes(path, bytes);
}

export async function createPointerAsset(project: WatchfaceProject, color = "#ffffff"): Promise<ProjectAsset> {
  const geometry = pointerGeometry();
  const path = uniqueAssetPath(project, "generated/pointer_bar.png");
  const bytes = await createRoundedPngBytes(geometry.width, geometry.height, color, geometry.width / 2);
  return createProjectAssetFromBytes(path, bytes);
}

export interface DigitAtlasResult {
  assets: ProjectAsset[];
  paths: string[];
}

/**
 * 数字图集统一单元格尺寸。
 *
 * 修复（HoroSmith 2026-12-06，dev.7）：以前每张字符图按自己的文字宽度切图，
 * 结果 0-9 每张尺寸都不一样，导出时被 `ImageArray 中所有 PNG 必须尺寸相同` 拦住（12 个错误里占 2 个）。
 * 现在先量出最宽的字符，所有字符共用同一个单元格，字形在其中居中。
 */
export function digitAtlasCell(fontSize: number, maxTextWidth: number): { width: number; height: number } {
  const padding = Math.max(4, Math.round(fontSize * 0.12));
  return {
    width: Math.max(1, Math.ceil(maxTextWidth) + padding),
    height: Math.max(1, Math.ceil(fontSize * 1.3)),
  };
}

/**
 * 生成数字图集（0-9 . -）的默认 PNG。
 * 手机上点「数字时间」时如果还没有图集，至少先让组件可见、可编译；
 * 用户之后可在属性面板整套替换成自己的数字图。
 */
export async function createDigitAtlasAssets(
  project: WatchfaceProject,
  options: { fontSize?: number; color?: string; fontFamily?: string } = {},
): Promise<DigitAtlasResult> {
  const fontSize = Math.max(8, Math.round(options.fontSize ?? 64));
  const color = options.color ?? "#ffffff";
  // 合规修复（dev.14）：默认预览字体改用随包的 Noto Sans（OFL-1.1），不再引用 MiSans 家族
  //（MiSans 字体协议禁止再分发字体本体，与 GPL-3.0 §7 冲突）。
  const fontFamily = options.fontFamily ?? "'Noto Sans', notosans, sans-serif";
  // 修复（HoroSmith 2026-12-09，dev.11）：帧序错了。
  // 规格是「帧 0..9 = 0..9、帧 10 = 负号、帧 11 = 小数点」（docs/format/font-atlas-spec.md §2，
  // A 级实测），旧实现把小数点放帧 10、负号放帧 11，设备上会把 `.` 画成横条、`-` 画成点。
  // 帧序现在统一来自 `atlasChars(12)`，生成器和「按文件名匹配」只有一个来源。
  const chars: Array<{ char: string; name: string }> = atlasChars(12).map((char) => ({
    char,
    name: char === "-" ? "minus" : char === "." ? "dot" : char,
  }));
  const assets: ProjectAsset[] = [];
  const paths: string[] = [];
  const knownAssets: Record<string, ProjectAsset> = { ...project.assets };
  const measureCanvas = createCanvas(8, 8);
  const measureContext = measureCanvas.getContext("2d");
  if (!measureContext) throw new Error("当前环境不支持 Canvas 2D");
  measureContext.font = `600 ${fontSize}px ${fontFamily}`;
  const maxTextWidth = chars.reduce(
    (widest, entry) => Math.max(widest, measureContext.measureText(entry.char).width),
    1,
  );
  const cell = digitAtlasCell(fontSize, maxTextWidth);
  const folder = uniqueAssetFolder(project, "generated/digits");
  for (const entry of chars) {
    const canvas = createCanvas(cell.width, cell.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境不支持 Canvas 2D");
    context.font = `600 ${fontSize}px ${fontFamily}`;
    context.fillStyle = color;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(entry.char, cell.width / 2, cell.height / 2 + fontSize * 0.02);
    const bytes = await canvasToBytes(canvas);
    const desired = `${folder}/${entry.name}.png`;
    const path = uniqueAssetPath({ ...project, assets: knownAssets }, desired);
    const asset = await createProjectAssetFromBytes(path, bytes);
    knownAssets[path] = asset;
    assets.push(asset);
    paths.push(path);
  }
  return { assets, paths };
}

/** 只有一帧的占位图集：给区间图片/帧动画先兜底，保证组件可见、能通过校验。 */
export async function createDefaultFrameAsset(project: WatchfaceProject, color = "#ffffff"): Promise<ProjectAsset> {
  const path = uniqueAssetPath(project, "generated/frame.png");
  const bytes = await createRoundedPngBytes(64, 64, color, 12);
  return createProjectAssetFromBytes(path, bytes);
}
