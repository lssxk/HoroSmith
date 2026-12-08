/**
 * 新增文件（HoroSmith 2026-12-06，dev.7）：导出前自动修复「代码造成的」结构问题。
 *
 * 背景：用户按提示一个个加组件（全部用默认素材），导出时被 12 条校验错误拦住。逐条查下来，
 * 没有一条是用户的设计错误，全是 dev.6 及更早版本的创建逻辑留下的：
 *   1. 新建资源把 defaults 原样写进 XML，O62 不认识 supportRecolor，即使是 "false" 也报「设备不支持」（7 条）；
 *   2. 默认数字图集每张字符图按自己的文字宽度切，ImageArray 尺寸不一致（2 条）；
 *   3. 「添加资源」给 Translation 也补了一条 Layout，Layout 不能引用 Translation（1 条）；
 *   4. Translation / Slot 建了空壳，格式要求至少一个子项（2 条）。
 *
 * 旧逻辑已经改掉（新建工程不会再这样），但**已经存下来的工程**还在。这个模块负责在导出前
 * 把这类「等价于没写的属性 / 误放的布局 / 空的必填子项 / 尺寸不齐的图集」就地修好，
 * 并把每一处改动如实返回给界面展示，不静默吞掉。
 *
 * 只处理结构性、无歧义的问题；用户真实的设计意图（例如真的打开了 supportRecolor）不会被改。
 */
import {
  FORMAT_RESOURCE_DEFINITION_MAP,
  FORMAT_STRUCTURE,
} from "../format-definition/manifestFormat";
import { isManifestAttributeSupported, isManifestResourceSupported } from "../device-definition";
import {
  cloneProject,
  createId,
  getResourceName,
  isPreviewResource,
  normalizePath,
  refName,
  type Attributes,
  type ProjectAsset,
  type ResourceType,
  type WatchfaceProject,
  type WatchfaceResource,
} from "./model";
import { createProjectAssetFromBytes, PROJECT_PREVIEW_DIRECTORY } from "./projectIO";
import { convertRasterAssetToPng, isRasterImagePath, MAX_RASTER_SIDE, uniquePngPath } from "./imageImport";
import { normalizeDataSource } from "./dataSourceValue";
import { layoutAnchorOffsetFactor } from "./layoutPlacement";
import { resampleAssetTo } from "./resourceScale";
import { croppedAssetPixels, visibleAreaOf } from "./visibleArea";

export interface ProjectRepairResult {
  project: WatchfaceProject;
  /** 每一条都是可以直接展示给用户的中文说明；为空表示工程没有问题。 */
  fixes: string[];
  /**
   * 新增（HoroSmith 2026-12-08，2.1.1）：被修复改写的素材（目前只有按可视区域裁切的壁纸）。
   * 调用方（编译面板）需要把它们写回工程目录，否则下次打开又拿到方形旧图。
   */
  changedAssets?: ProjectAsset[];
  /**
   * 新增（HoroSmith 2026-12-08，2.1.1 修复）：转成 PNG 后作废的旧素材路径。
   * 调用方写回新 PNG 之后应删掉这些旧文件（`.jpg` 等），否则重新打开工程会同时看到两份素材。
   */
  removedAssetPaths?: string[];
}

/** Layout@ref 允许引用的资源类型，直接取自格式规范，避免两处各写一份。 */
export const LAYOUT_REFERENCE_TYPES: readonly ResourceType[] =
  FORMAT_STRUCTURE.theme.child.fields.find((field) => field.key === "ref")?.referenceTypes ?? [];

const LAYOUT_REFERENCE_TYPE_SET = new Set<string>(LAYOUT_REFERENCE_TYPES);

/**
 * 新增（HoroSmith 2026-12-07，2.1.1 修订）：把图片格式归一化成 indexed8。
 *
 * 证据：9 份真实 O62 表盘包（官方 + 第三方）的图像块全部是 sign=0x10 / indexed8；
 * RGBA32 没有任何样本支撑，且解压内存是 indexed8 的 4 倍 —— 真机上表现为
 * 「装包即无限重启 / 恢复出厂」（用户实测 resource (14).bin）、「表盘全黑」（resource (15).bin）。
 * 显式写了别的格式的旧工程在导出前改回 indexed8，并把改动如实告诉用户。
 */
function normalizeImageFormats(project: WatchfaceProject, fixes: string[]): number {
  let fixed = 0;
  for (const resource of project.resources) {
    if (resource.type !== "Image" && resource.type !== "ImageArray") continue;
    const format = resource.attrs.format;
    if (!format || format === "indexed8") continue;
    resource.attrs.format = "indexed8";
    fixed += 1;
    fixes.push(`${getResourceName(resource)}：图片格式 ${format} 改为 indexed8（实测机型只认 indexed8，且体积/内存小 4 倍）`);
  }
  return fixed;
}

/**
 * 新增（HoroSmith 2026-12-07，2.1.1 修订）：清理「不是缩略图」的样式预览图引用。
 *
 * 用户把背景大图设成了样式预览图，导出的预览块就跟着变成 1536×1152 / 807 KB（resource (14).bin
 * 的 6 MB 里有一大半是它），手表轮盘加载这张大图同样会出问题。这里把不合格的引用清掉，
 * 编译面板随后按画布渲染生成真正的 326×326 indexed8 缩略图。
 * 判据：引用的 Image 必须在 `_preview` 目录下（即由预览生成器产出），且像素尺寸等于缩略图边长。
 */
function normalizeThemePreviewRefs(project: WatchfaceProject, fixes: string[]): number {
  const previewSide = Math.min(Math.min(project.canvas.width, project.canvas.height), 326);
  const resourceByName = new Map<string, WatchfaceResource>();
  for (const resource of project.resources) resourceByName.set(getResourceName(resource), resource);
  let fixed = 0;
  for (const theme of project.themes) {
    const ref = theme.attrs.preview;
    if (!ref) continue;
    const name = refName(ref);
    const resource = resourceByName.get(name);
    const src = normalizePath(resource?.attrs.src ?? "");
    const asset = src ? project.assets[src] : undefined;
    const width = Number(asset?.width);
    const height = Number(asset?.height);
    const isThumbnail = Boolean(resource && resource.type === "Image" && (src.startsWith(`${PROJECT_PREVIEW_DIRECTORY}/`) || name.startsWith("_preview_")))
      && width === previewSide && height === previewSide;
    if (isThumbnail) continue;
    // 只删属性，不删资源：那可能是用户自己的背景图，别的布局还在用。
    delete theme.attrs.preview;
    fixed += 1;
    const reason = resource ? `${width || "?"}×${height || "?"}（应为 ${previewSide}×${previewSide} 缩略图）` : "引用的图片不存在";
    fixes.push(`样式「${theme.attrs.name || "未命名"}」的预览图引用 ${name} 不是缩略图（${reason}），导出时按画布重新生成`);
  }
  return fixed;
}

/**
 * 删除「设备根本不支持、值又恰好等于格式默认值」的属性：它等价于没写。
 * 返回是否有改动。
 */
function pruneNoopAttributes(
  attrs: Attributes,
  device: WatchfaceProject["device"],
  target: string,
  defaults: Attributes,
): boolean {
  let changed = false;
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined) {
      delete attrs[key];
      changed = true;
      continue;
    }
    if (isManifestAttributeSupported(device, target, key)) continue;
    if (defaults[key] === value) {
      delete attrs[key];
      changed = true;
    }
  }
  return changed;
}

function pruneProjectAttributes(project: WatchfaceProject): number {
  let pruned = 0;
  for (const resource of project.resources) {
    const defaults = FORMAT_RESOURCE_DEFINITION_MAP[resource.type]?.defaults ?? {};
    if (pruneNoopAttributes(resource.attrs, project.device, resource.type, defaults)) pruned += 1;
  }
  for (const theme of project.themes) {
    if (pruneNoopAttributes(theme.attrs, project.device, "Theme", {})) pruned += 1;
    for (const layout of theme.layouts) {
      if (pruneNoopAttributes(layout.attrs, project.device, "Layout", {})) pruned += 1;
    }
  }
  return pruned;
}

function dropInvalidLayouts(project: WatchfaceProject): number {
  const resourcesByName = new Map<string, WatchfaceResource>();
  for (const resource of project.resources) resourcesByName.set(getResourceName(resource), resource);
  let dropped = 0;
  for (const theme of project.themes) {
    theme.layouts = theme.layouts.filter((layout) => {
      const target = resourcesByName.get(refName(layout.attrs.ref ?? ""));
      if (target && LAYOUT_REFERENCE_TYPE_SET.has(target.type)) return true;
      dropped += 1;
      return false;
    });
  }
  return dropped;
}

/**
 * 新增（HoroSmith 2026-12-07，dev.9）：补上「必填且格式有默认值」的属性。
 *
 * 旧版「添加资源」只写用户填的字段，`Image` 的 compressMethod/format、`ImageArray` 的同名字段
 * 这类必填但带默认值的属性会缺失 —— 即使补了 src 也过不了校验。
 * 这里按格式默认值补齐，名字冲突时加序号，避免出现两个同名资源。
 */
function fillRequiredDefaults(project: WatchfaceProject): number {
  let filled = 0;
  const usedNames = new Set(project.resources.map(getResourceName).filter(Boolean));
  const fill = (attrs: Attributes, fields: readonly { key: string; required?: boolean }[], defaults: Attributes) => {
    for (const field of fields) {
      if (!field.required || attrs[field.key]) continue;
      const fallback = defaults[field.key];
      if (!fallback) continue;
      if (field.key === "name") {
        let candidate = fallback;
        let index = 2;
        while (usedNames.has(candidate)) {
          candidate = `${fallback}_${index}`;
          index += 1;
        }
        usedNames.add(candidate);
        attrs.name = candidate;
      } else {
        attrs[field.key] = fallback;
      }
      filled += 1;
    }
  };
  for (const resource of project.resources) {
    const definition = FORMAT_RESOURCE_DEFINITION_MAP[resource.type];
    if (!definition) continue;
    fill(resource.attrs, definition.fields, definition.defaults);
    if (!definition.child) continue;
    for (const child of resource.children) {
      fill(child.attrs, definition.child.fields, definition.defaults);
    }
  }
  return filled;
}

/**
 * 新增（HoroSmith 2026-12-10，dev.14）：把数据源属性归一化成规范写法。
 *
 * 真机反馈：工程里只剩一条
 * `Resources/DataItemImageNumber[@name='ImageNumber1'] source 必须为指标名称或不带 0x 的十六进制代码`，
 * 导出被这条挡住。这类写法几乎都是「从别处抄来的等价写法」——`0x0811`、`小时`、`TIMEHOUR`，
 * 编码含义没错，只是不符合校验器认的形式。这里只做等价改写（见 core/dataSourceValue.ts），
 * 认不出来的写法原样保留，交给用户自己选，绝不猜一个指标替用户签名。
 */
function normalizeDataSources(project: WatchfaceProject, fixes: string[]): number {
  let fixed = 0;
  const apply = (attrs: Attributes, fields: readonly { key: string; type: string }[], label: string) => {
    for (const field of fields) {
      if (field.type !== "dataSource") continue;
      const current = attrs[field.key];
      if (!current) continue;
      const normalized = normalizeDataSource(project.device, current);
      if (!normalized || normalized.value === current) continue;
      attrs[field.key] = normalized.value;
      fixes.push(`${label}：数据源「${current}」→「${normalized.value}」${normalized.reason ? `（${normalized.reason}）` : ""}`);
      fixed += 1;
    }
  };
  for (const resource of project.resources) {
    const definition = FORMAT_RESOURCE_DEFINITION_MAP[resource.type];
    if (!definition) continue;
    const label = getResourceName(resource) || resource.type;
    apply(resource.attrs, definition.fields, label);
    const childDefinition = definition.child;
    if (!childDefinition) continue;
    for (const child of resource.children) {
      apply(child.attrs, childDefinition.fields, `${label}/${child.tag ?? childDefinition.tag}`);
    }
  }
  return fixed;
}

function fillTranslationItems(project: WatchfaceProject): number {
  const language = isManifestAttributeSupported(project.device, "Translation/Item", "language") ? "zh_CN" : "en_US";
  let filled = 0;
  for (const resource of project.resources) {
    if (resource.type !== "Translation" || resource.children.length > 0) continue;
    resource.children.push({ id: createId("child"), attrs: { language, str: "表盘名称" } });
    filled += 1;
  }
  return filled;
}

function nextWidgetName(project: WatchfaceProject): string {
  const names = new Set(project.resources.map(getResourceName));
  let index = 1;
  while (names.has(`Widget${index}`)) index += 1;
  return `Widget${index}`;
}

function createWidget(project: WatchfaceProject): WatchfaceResource {
  const defaults = FORMAT_RESOURCE_DEFINITION_MAP.Widget.defaults;
  const attrs: Attributes = { ...defaults };
  pruneNoopAttributes(attrs, project.device, "Widget", defaults);
  const widget: WatchfaceResource = {
    id: createId("resource"),
    type: "Widget",
    attrs: { ...attrs, name: nextWidgetName(project) },
    children: [],
  };
  project.resources.push(widget);
  return widget;
}

function fillSlotItems(project: WatchfaceProject): number {
  if (!isManifestResourceSupported(project.device, "Widget")) return 0;
  const resourcesByName = new Map<string, WatchfaceResource>();
  for (const resource of project.resources) resourcesByName.set(getResourceName(resource), resource);
  let filled = 0;
  for (const resource of project.resources) {
    if (resource.type !== "Slot") continue;
    const isItem = (child: WatchfaceResource["children"][number]) => !child.tag || child.tag === "Item";
    const kept = resource.children.filter((child) => {
      if (!isItem(child)) return true;
      const target = resourcesByName.get(refName(child.attrs.ref ?? ""));
      return target?.type === "Widget";
    });
    const changed = kept.length !== resource.children.length;
    resource.children = kept;
    if (!kept.some(isItem)) {
      const widget = createWidget(project);
      resourcesByName.set(getResourceName(widget), widget);
      resource.children.push({ id: createId("child"), attrs: { ref: `@${getResourceName(widget)}` } });
      filled += 1;
    } else if (changed) {
      filled += 1;
    }
  }
  return filled;
}

/** 图集统一尺寸时取的长宽：全一致返回 null，否则取各项最大值。 */
export function uniformCellSize(sizes: ReadonlyArray<{ width: number; height: number }>): { width: number; height: number } | null {
  if (sizes.length < 2) return null;
  const width = Math.max(...sizes.map((size) => size.width));
  const height = Math.max(...sizes.map((size) => size.height));
  if (sizes.every((size) => size.width === width && size.height === height)) return null;
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

const MAX_PAD_DIMENSION = 2048;

/**
 * 把一张图补透明边到指定尺寸（内容居中，不缩放），返回新素材。
 * 环境不支持 canvas / 图片过大时返回 null，调用方保留原图和原错误提示。
 */
async function padPngAsset(asset: ProjectAsset, width: number, height: number): Promise<ProjectAsset | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null;
  if (width > MAX_PAD_DIMENSION || height > MAX_PAD_DIMENSION) return null;
  if ((asset.width === width && asset.height === height) || asset.width === undefined || asset.height === undefined) return null;
  try {
    const bitmap = await createImageBitmap(asset.blob);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return null;
    }
    context.drawImage(bitmap, Math.round((width - bitmap.width) / 2), Math.round((height - bitmap.height) / 2));
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return null;
    return createProjectAssetFromBytes(asset.path, new Uint8Array(await blob.arrayBuffer()));
  } catch {
    return null;
  }
}

async function alignImageArraySizes(project: WatchfaceProject, fixes: string[]): Promise<void> {
  for (const resource of project.resources) {
    if (resource.type !== "ImageArray" || resource.children.length < 2) continue;
    const entries = resource.children
      .map((child) => normalizePath(child.attrs.src ?? ""))
      .map((path) => {
        const asset = project.assets[path];
        return asset?.width && asset?.height ? { path, asset, width: asset.width, height: asset.height } : null;
      })
      .filter((entry): entry is { path: string; asset: ProjectAsset; width: number; height: number } => Boolean(entry));
    const cell = uniformCellSize(entries.map((entry) => ({ width: entry.width, height: entry.height })));
    if (!cell) continue;
    let padded = 0;
    for (const entry of entries) {
      if (entry.width === cell.width && entry.height === cell.height) continue;
      const nextAsset = await padPngAsset(entry.asset, cell.width, cell.height);
      if (!nextAsset) continue;
      project.assets = { ...project.assets, [entry.path]: nextAsset };
      padded += 1;
    }
    if (padded > 0) {
      fixes.push(`${getResourceName(resource)}：${padded} 张图尺寸不一致，已补透明边到 ${cell.width}×${cell.height}`);
    }
  }
}

/**
 * 新增（HoroSmith 2026-12-08，2.1.1 修复）：把非 PNG 的位图素材转成 PNG。
 *
 * 真机反馈：导入 JPG 之后读不出像素尺寸。就算尺寸补上了，导出仍会被
 * 「图片资源必须使用 PNG」（`core/validation.ts`）拦住，而旧的「缺少图片」修复会直接把它
 * 换成 64×64 占位图 —— 用户选的图根本没进表盘。
 *
 * 导入链路已经改成「导入即转 PNG」（`core/imageImport.ts`），这里兜住**旧工程里已经存下来的
 * JPG / WebP / GIF / BMP**：导出前把被 `Image` / `ImageArray` 引用的非 PNG 位图重编码成 PNG，
 * 并改写资源里的 `src`（同时返回旧路径，由编译面板删掉磁盘上的旧文件）。
 * 只处理**被引用**的素材：没放到画布上的素材不进 bin，也就不必动。
 */
async function normalizeRasterAssetsToPng(
  project: WatchfaceProject,
  fixes: string[],
): Promise<{ changed: ProjectAsset[]; removedPaths: string[] }> {
  const referenced = new Set<string>();
  for (const resource of project.resources) {
    if (resource.attrs.src) referenced.add(normalizePath(resource.attrs.src));
    for (const child of resource.children) {
      if (child.attrs.src) referenced.add(normalizePath(child.attrs.src));
    }
  }

  const taken = new Set(Object.keys(project.assets));
  const renamed = new Map<string, string>();
  const changed: ProjectAsset[] = [];
  const removedPaths: string[] = [];

  for (const path of [...referenced]) {
    if (/\.png$/i.test(path) || !isRasterImagePath(path)) continue;
    const asset = project.assets[path];
    if (!asset) continue;
    const converted = await convertRasterAssetToPng(asset);
    if (!converted) continue;
    const targetPath = uniquePngPath(taken, path);
    taken.add(targetPath);
    taken.delete(path);
    const next: ProjectAsset = { ...converted.asset, path: targetPath };
    project.assets[targetPath] = next;
    delete project.assets[path];
    renamed.set(path, targetPath);
    changed.push(next);
    removedPaths.push(path);
    const sizeNote = converted.downscaled
      ? `（${converted.downscaled.sourceWidth}×${converted.downscaled.sourceHeight} → `
        + `${converted.downscaled.width}×${converted.downscaled.height}，超过 ${MAX_RASTER_SIDE}px 等比缩小）`
      : "";
    fixes.push(`图片素材 ${path} 不是 PNG，已转成 ${targetPath}${sizeNote}（表盘格式只认 PNG）`);
  }

  if (renamed.size > 0) {
    for (const resource of project.resources) {
      const rewrite = (attrs: Attributes) => {
        const current = attrs.src ? normalizePath(attrs.src) : "";
        const target = current ? renamed.get(current) : undefined;
        if (target) attrs.src = target;
      };
      rewrite(resource.attrs);
      for (const child of resource.children) rewrite(child.attrs);
    }
  }
  return { changed, removedPaths };
}

/**
 * 新增（HoroSmith 2026-12-07，dev.9）：补齐「必填素材属性」。
 *
 * 用户报的 3 条错误：
 *   `Image[@name='Image1'] 缺少必填属性 src`
 *   `ImageArray[@name='ImageArray1'] ImageArray 至少需要一张图片`
 *   `File[@name='File1'] 缺少必填属性 filename`
 * 全部来自「添加资源」只建了一个空壳：Image/File 的 `src`/`filename` 是必填的素材路径，
 * ImageArray 还要求至少一张子图。旧版本点一下就直接 push 一个没有素材的资源，导出必然被拦。
 *
 * 现在的修复策略（只处理「空壳」，不动用户真实选择）：
 *   - Image 没有可用图片 → 用工程里已有的图片，实在没有就用内置的灰色占位图（不缩放、不伪造用户素材）；
 *   - ImageArray 没有有效子图 → 用同样方式补一张；引用了不存在文件的子项会被移除；
 *   - File 没有可指向文件 → 工程里有非图片素材就用它，没有就删掉这个空壳资源
 *     （「附加文件」在安装时释放脚本，凭空造内容比删掉更危险），随后指向它的图层会一起清掉。
 */
const PLACEHOLDER_IMAGE_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAZElEQVR42u3QQREAAAgDoEVfFKOaw5MHBUjb+SwCBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIEDAfQtDkwH/wEMHzwAAAABJRU5ErkJggg==";

export const GENERATED_ASSET_DIRECTORY = "_generated";
export const PLACEHOLDER_IMAGE_PATH = `${GENERATED_ASSET_DIRECTORY}/placeholder.png`;

function decodeBase64(base64: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  const nodeBuffer = (globalThis as { Buffer?: { from: (value: string, encoding: string) => Uint8Array } }).Buffer;
  if (nodeBuffer) return new Uint8Array(nodeBuffer.from(base64, "base64"));
  throw new Error("当前环境不支持 base64 解码");
}

function isUsableImagePath(project: WatchfaceProject, path: string): boolean {
  const normalized = normalizePath(path);
  if (!/\.png$/i.test(normalized)) return false;
  if (!project.assets[normalized]) return false;
  // 预览块是 464×464 的整屏截图，绝不能拿来当组件素材，否则画布上会出现一整张表盘。
  return !normalized.startsWith(`${PROJECT_PREVIEW_DIRECTORY}/`);
}

function usableImagePaths(project: WatchfaceProject): string[] {
  return Object.keys(project.assets)
    .map((path) => normalizePath(path))
    .filter((path) => isUsableImagePath(project, path) && !path.startsWith(`${GENERATED_ASSET_DIRECTORY}/`))
    .sort();
}

function usableFilePaths(project: WatchfaceProject): string[] {
  return Object.keys(project.assets)
    .map((path) => normalizePath(path))
    .filter((path) => !!project.assets[path] && !/\.png$/i.test(path) && !path.startsWith(`${PROJECT_PREVIEW_DIRECTORY}/`))
    .sort();
}

async function ensurePlaceholderImage(project: WatchfaceProject): Promise<string | null> {
  if (project.assets[PLACEHOLDER_IMAGE_PATH]) return PLACEHOLDER_IMAGE_PATH;
  try {
    const asset = await createProjectAssetFromBytes(PLACEHOLDER_IMAGE_PATH, decodeBase64(PLACEHOLDER_IMAGE_BASE64));
    project.assets = { ...project.assets, [asset.path]: asset };
    if (!project.assetFolders.includes(GENERATED_ASSET_DIRECTORY)) {
      project.assetFolders = [...project.assetFolders, GENERATED_ASSET_DIRECTORY].sort();
    }
    return asset.path;
  } catch {
    return null;
  }
}

async function fillMissingAssetReferences(project: WatchfaceProject, fixes: string[]): Promise<void> {
  const removedFiles: string[] = [];
  for (const resource of [...project.resources]) {
    if (resource.type === "Image") {
      // 修复（HoroSmith 2026-12-07，2.1.1 修订）：样式预览图资源（`_preview/...`）不能被当成
      // 「缺少图片」去补占位图 —— 它本来就该指向 `_preview/` 目录，补成占位图等于把
      // 缩略图换成了别的图，导出后预览块就错了。
      if (isPreviewResource(resource)) continue;
      const src = normalizePath(resource.attrs.src ?? "");
      // 修复（HoroSmith 2026-12-08，2.1.1）：文件确实在工程里就不算「缺少图片」。
      // 转码失败的非 PNG 素材（坏图 / 老内核）保留原引用，让校验器如实报
      // 「图片资源必须使用 PNG」—— 悄悄换成 64×64 占位图比报错更难排查。
      if (project.assets[src] || isUsableImagePath(project, src)) continue;
      const fallback = usableImagePaths(project)[0] ?? await ensurePlaceholderImage(project);
      if (!fallback) continue;
      resource.attrs.src = fallback;
      fixes.push(`${getResourceName(resource)}：缺少图片，已用 ${fallback} 补上（可在属性里换图）`);
      continue;
    }

    if (resource.type === "ImageArray") {
      const valid = resource.children.filter((child) => {
        const src = normalizePath(child.attrs.src ?? "");
        return Boolean(project.assets[src]) || isUsableImagePath(project, src);
      });
      const dropped = resource.children.length - valid.length;
      resource.children = valid;
      if (valid.length === 0) {
        const fallback = usableImagePaths(project)[0] ?? await ensurePlaceholderImage(project);
        if (fallback) {
          resource.children.push({ id: createId("child"), attrs: { src: fallback } });
          fixes.push(`${getResourceName(resource)}：图集是空的，已补一张 ${fallback}（可在属性里继续加图）`);
        }
      } else if (dropped > 0) {
        fixes.push(`${getResourceName(resource)}：移除了 ${dropped} 张找不到文件的图`);
      }
      continue;
    }

    if (resource.type === "File") {
      const filename = normalizePath(resource.attrs.filename ?? "");
      if (filename && project.assets[filename]) continue;
      const fallback = usableFilePaths(project)[0];
      if (fallback) {
        resource.attrs.filename = fallback;
        fixes.push(`${getResourceName(resource)}：缺少文件路径，已用 ${fallback} 补上`);
      } else {
        removedFiles.push(resource.id);
      }
    }
  }

  if (removedFiles.length > 0) {
    const names = project.resources
      .filter((resource) => removedFiles.includes(resource.id))
      .map((resource) => getResourceName(resource))
      .join("、");
    project.resources = project.resources.filter((resource) => !removedFiles.includes(resource.id));
    fixes.push(`移除 ${removedFiles.length} 个没有文件可指向的「附加文件」资源（${names}）`);
  }
}

/**
 * 修改（HoroSmith 2026-12-07，2.1.1 修订）：把「超出画布」的图片裁到画布可见区域。
 *
 * 真机上出现过的两个严重问题都出在这里：
 *  1. `resource (14).bin` 单张 1536×1152 的 RGBA32 背景图 → 解压后 7 MB 原始像素，
 *     手表解不进去（内存不够）→ 无限重启 / 恢复出厂（用户实测）；
 *  2. 预览块引用的是同一张背景图 → 缩略图也变成 1536×1152（807 KB），包体 6 MB。
 *
 * 口径（与「素材尺寸 = 像素尺寸」一致，不改任何格式字段）：
 *  - 图片在画布外的部分**永远看不见**（画布 `overflow:hidden` + 手表屏幕就那么大），
 *    所以按「图片矩形 ∩ 画布矩形」裁切，同时把 Layout 的 x/y 换算回裁切后的位置 —— 视觉零差异；
 *  - 同一素材被多处使用、或还被别的资源 / 图集引用时不动（裁一块会破坏另一处）；
 *  - 裁完正好盖满画布时仍按设备圆角蒙版（壁纸四角透明，修「长按编辑闪方形」）；
 *  - 已经是裁好的素材（完全落在画布内）直接跳过，重复导出幂等。
 */
async function cropImagesToCanvas(
  project: WatchfaceProject,
  fixes: string[],
): Promise<ProjectAsset[]> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return [];
  const area = visibleAreaOf(project);
  if (area.width <= 0 || area.height <= 0) return [];

  const resourceByName = new Map<string, WatchfaceResource>();
  for (const resource of project.resources) {
    resourceByName.set(getResourceName(resource), resource);
  }

  // 素材被多少条资源的 src / 图集子项引用：>1 说明同时当图标/图集帧用，不能随便裁。
  const srcUsage = new Map<string, number>();
  for (const resource of project.resources) {
    const addPath = (path: string | undefined) => {
      if (!path) return;
      const normalized = normalizePath(path);
      srcUsage.set(normalized, (srcUsage.get(normalized) ?? 0) + 1);
    };
    addPath(resource.attrs.src);
    for (const child of resource.children) addPath(child.attrs.src);
  }

  // 资源名被别的资源引用（`@name`）：说明它不只是画布上的一张图。
  const nameReferencedByResource = new Set<string>();
  for (const resource of project.resources) {
    const scan = (attrs: Attributes) => {
      for (const value of Object.values(attrs)) {
        if (!value || !value.startsWith("@")) continue;
        const name = value.slice(1);
        if (name !== getResourceName(resource)) nameReferencedByResource.add(name);
      }
    };
    scan(resource.attrs);
    for (const child of resource.children) scan(child.attrs);
  }

  interface LayoutRef {
    themeId: string;
    layoutId: string;
    factor: number;
    imageLeft: number;
    imageTop: number;
    align?: string;
  }

  interface Candidate {
    resourceName: string;
    assetPath: string;
    sourceX: number;
    sourceY: number;
    width: number;
    height: number;
    /** 裁切后图片左上角在画布里的坐标（再按锚点系数换算回 Layout 的 x/y）。 */
    targetLeft: number;
    targetTop: number;
    maskRadius: number;
    layouts: LayoutRef[];
    /** 来自主题 bg（没有 Layout，只按居中裁切）。 */
    fromThemeBackground?: boolean;
  }

  const candidates = new Map<string, Candidate>();

  const addCandidate = (candidate: Candidate) => {
    const existing = candidates.get(candidate.assetPath);
    if (!existing) {
      candidates.set(candidate.assetPath, { ...candidate, layouts: [...candidate.layouts] });
      return;
    }
    const sameCrop = existing.sourceX === candidate.sourceX
      && existing.sourceY === candidate.sourceY
      && existing.width === candidate.width
      && existing.height === candidate.height
      && existing.maskRadius === candidate.maskRadius;
    if (!sameCrop) {
      // 同一份素材在不同位置裁出不同区域 —— 裁哪一块都会破坏另一处，放弃这块。
      candidates.delete(candidate.assetPath);
      return;
    }
    existing.layouts.push(...candidate.layouts);
  };

  const consider = (
    resource: WatchfaceResource,
    assetPath: string,
    asset: ProjectAsset | undefined,
    imageLeft: number,
    imageTop: number,
    width: number,
    height: number,
    layoutRef: LayoutRef | null,
  ) => {
    if (!asset) return;
    if (!Number.isFinite(imageLeft) || !Number.isFinite(imageTop)) return;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    const imageRight = imageLeft + width;
    const imageBottom = imageTop + height;
    // 完全落在画面外：可能是用户故意放在画布外备用的，原样保留。
    if (imageRight <= 0 || imageBottom <= 0 || imageLeft >= area.width || imageTop >= area.height) return;
    // 完全落在画面内：没有可裁的部分。
    if (imageLeft >= 0 && imageTop >= 0 && imageRight <= area.width && imageBottom <= area.height) return;

    const cropLeft = Math.max(0, Math.floor(imageLeft));
    const cropTop = Math.max(0, Math.floor(imageTop));
    const cropRight = Math.min(area.width, Math.ceil(imageRight));
    const cropBottom = Math.min(area.height, Math.ceil(imageBottom));
    const cropWidth = cropRight - cropLeft;
    const cropHeight = cropBottom - cropTop;
    if (cropWidth <= 0 || cropHeight <= 0) return;

    const sourceX = Math.max(0, Math.round(cropLeft - imageLeft));
    const sourceY = Math.max(0, Math.round(cropTop - imageTop));
    const coversAll = cropLeft === 0 && cropTop === 0
      && cropWidth === area.width && cropHeight === area.height;

    addCandidate({
      resourceName: getResourceName(resource),
      assetPath,
      sourceX,
      sourceY,
      width: cropWidth,
      height: cropHeight,
      targetLeft: cropLeft,
      targetTop: cropTop,
      maskRadius: coversAll ? area.cornerRadius : 0,
      layouts: layoutRef ? [layoutRef] : [],
      fromThemeBackground: layoutRef ? undefined : true,
    });
  };

  for (const theme of project.themes) {
    for (const layout of theme.layouts) {
      const name = refName(layout.attrs.ref);
      if (!name) continue;
      const resource = resourceByName.get(name);
      if (!resource || resource.type !== "Image") continue;
      const assetPath = normalizePath(resource.attrs.src ?? "");
      const asset = project.assets[assetPath];
      if (!asset) continue;
      const assetWidth = Number(asset.width);
      const assetHeight = Number(asset.height);
      if (!Number.isFinite(assetWidth) || !Number.isFinite(assetHeight) || assetWidth <= 0 || assetHeight <= 0) continue;
      const factor = layoutAnchorOffsetFactor(resource.attrs.align, resource.type);
      const x = Number(layout.attrs.x);
      const y = Number(layout.attrs.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const imageLeft = x - assetWidth * factor;
      consider(resource, assetPath, asset, imageLeft, y, assetWidth, assetHeight, {
        themeId: theme.id,
        layoutId: layout.id,
        factor,
        imageLeft,
        imageTop: y,
        align: resource.attrs.align,
      });
    }

    // 主题级背景图（Theme@bg）：没有 Layout，素材按画布居中铺（超出部分被裁掉）。
    const bgName = refName(theme.attrs.bg);
    if (bgName) {
      const resource = resourceByName.get(bgName);
      if (resource?.type === "Image") {
        const assetPath = normalizePath(resource.attrs.src ?? "");
        const asset = project.assets[assetPath];
        const assetWidth = Number(asset?.width);
        const assetHeight = Number(asset?.height);
        if (asset && Number.isFinite(assetWidth) && Number.isFinite(assetHeight) && assetWidth > 0 && assetHeight > 0
          && (assetWidth > area.width || assetHeight > area.height)) {
          const cropWidth = Math.min(assetWidth, area.width);
          const cropHeight = Math.min(assetHeight, area.height);
          addCandidate({
            resourceName: getResourceName(resource),
            assetPath,
            sourceX: Math.max(0, Math.round((assetWidth - cropWidth) / 2)),
            sourceY: Math.max(0, Math.round((assetHeight - cropHeight) / 2)),
            width: cropWidth,
            height: cropHeight,
            targetLeft: Math.round((area.width - cropWidth) / 2),
            targetTop: Math.round((area.height - cropHeight) / 2),
            maskRadius: cropWidth === area.width && cropHeight === area.height ? area.cornerRadius : 0,
            layouts: [],
            fromThemeBackground: true,
          });
        }
      }
    }
  }

  const changedAssets: ProjectAsset[] = [];
  for (const candidate of candidates.values()) {
    // 只处理「唯一用途就是画面上这张图」的资源。
    if (nameReferencedByResource.has(candidate.resourceName)) continue;
    if ((srcUsage.get(candidate.assetPath) ?? 0) > 1) continue;
    if (candidate.layouts.length === 0 && !candidate.fromThemeBackground) continue;

    const asset = project.assets[candidate.assetPath];
    if (!asset) continue;
    const cropped = await croppedAssetPixels(asset, {
      width: candidate.width,
      height: candidate.height,
      cornerRadius: area.cornerRadius,
      maskRadius: candidate.maskRadius,
      sourceX: candidate.sourceX,
      sourceY: candidate.sourceY,
      sourceWidth: candidate.width,
      sourceHeight: candidate.height,
    });
    if (!cropped) continue;
    project.assets[candidate.assetPath] = cropped;
    changedAssets.push(cropped);
    for (const reference of candidate.layouts) {
      const theme = project.themes.find((entry) => entry.id === reference.themeId);
      const layout = theme?.layouts.find((entry) => entry.id === reference.layoutId);
      if (!layout) continue;
      layout.attrs.x = String(Math.round(candidate.targetLeft + candidate.width * reference.factor));
      layout.attrs.y = String(Math.round(candidate.targetTop));
    }
    const originalWidth = Number(asset.width) || candidate.width;
    const originalHeight = Number(asset.height) || candidate.height;
    if (candidate.maskRadius > 0) {
      fixes.push(
        `壁纸「${candidate.resourceName}」已按 ${candidate.width}×${candidate.height} 可视区域裁切`
        + (candidate.maskRadius > 0 ? `（圆角 ${area.cornerRadius}，圆外透明）` : "")
        + "，手表进入编辑态不会再闪方形画面",
      );
    } else {
      fixes.push(
        `图片「${candidate.resourceName}」超出画面：已裁掉画面外的部分（${originalWidth}×${originalHeight} → ${candidate.width}×${candidate.height}），导出体积随之减小`,
      );
    }
  }
  return changedAssets;
}

/**
 * 新增（HoroSmith 2026-12-07，2.1.1 修订）：图集帧比画布还大时整体缩小。
 *
 * 真机现场（`resource (13).bin`）：ImageArray 的帧是 1536×1152，解压后每帧 1.7 MB，
 * 手表内存不够 → 重启。图集帧在设备上按**原始像素**绘制，比屏幕还大的帧本来就是设计错误，
 * 所以这里把所有帧按同一比例缩到画布范围内（保持帧尺寸一致，图集不会被写坏）。
 * 素材被别处共用（同一张图还当单图用）时不动，交给产物自检拦截并提示用户。
 */
async function shrinkOversizedImageArrays(
  project: WatchfaceProject,
  fixes: string[],
): Promise<ProjectAsset[]> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return [];
  const area = visibleAreaOf(project);
  const changed: ProjectAsset[] = [];

  const usage = new Map<string, number>();
  for (const resource of project.resources) {
    const add = (path: string | undefined) => {
      if (!path) return;
      const normalized = normalizePath(path);
      usage.set(normalized, (usage.get(normalized) ?? 0) + 1);
    };
    add(resource.attrs.src);
    for (const child of resource.children) add(child.attrs.src);
  }

  for (const resource of project.resources) {
    if (resource.type !== "ImageArray" || resource.children.length === 0) continue;
    const first = project.assets[normalizePath(resource.children[0]!.attrs.src ?? "")];
    const width = Number(first?.width);
    const height = Number(first?.height);
    if (!first || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue;
    if (width <= area.width && height <= area.height) continue;

    const paths = resource.children.map((child) => normalizePath(child.attrs.src ?? ""));
    // 同一帧被别的资源当单图/别的图集用 → 缩了会破坏另一处，跳过。
    if (paths.some((path) => (usage.get(path) ?? 0) > 1)) continue;

    const scale = Math.min(1, area.width / width, area.height / height);
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    let applied = 0;
    for (const path of paths) {
      const asset = project.assets[path];
      if (!asset) continue;
      const resized = await resampleAssetTo(asset, targetWidth, targetHeight);
      if (!resized) continue;
      project.assets[path] = resized;
      changed.push(resized);
      applied += 1;
    }
    if (applied > 0) {
      fixes.push(
        `图集「${getResourceName(resource)}」的帧 ${width}×${height} 超出画布 ${area.width}×${area.height}，`
        + `已整体缩到 ${targetWidth}×${targetHeight}（否则手表内存不够会重启）`,
      );
    }
  }
  return changed;
}

/**
 * 修复工程里由旧版本创建逻辑造成的结构问题。返回值里的 `project` 一定是新对象，
 * 未发生变化时内容与入参等价。
 */
export async function repairProject(project: WatchfaceProject): Promise<ProjectRepairResult> {
  const next = cloneProject(project);
  const fixes: string[] = [];
  const changedAssets: ProjectAsset[] = [];
  const removedAssetPaths: string[] = [];

  const pruned = pruneProjectAttributes(next);
  if (pruned > 0) fixes.push(`去掉 ${pruned} 个「设备不支持、值又等于默认值」的多余属性`);

  const filledDefaults = fillRequiredDefaults(next);
  if (filledDefaults > 0) fixes.push(`补上 ${filledDefaults} 个必填但有默认值的属性`);

  // 新增（HoroSmith 2026-12-10，dev.14）：数据源写成 0x0811 / 小时 / TIMEHOUR 这类等价形式时，
  // 先归一化成规范写法再校验，否则导出会一直被「source 必须为指标名称…」拦住。
  normalizeDataSources(next, fixes);

  // 新增（HoroSmith 2026-12-08，2.1.1 修复）：旧工程里的 JPG / WebP 素材先转成 PNG，
  // 再走「补必填素材」逻辑 —— 否则它们会被判成「缺少图片」换成占位图，用户选的图就丢了。
  const rasterAssets = await normalizeRasterAssetsToPng(next, fixes);
  changedAssets.push(...rasterAssets.changed);
  removedAssetPaths.push(...rasterAssets.removedPaths);

  // 先补必填素材（会删掉无法修复的「附加文件」空壳），再清理引用了这些资源的布局。
  await fillMissingAssetReferences(next, fixes);

  const droppedLayouts = dropInvalidLayouts(next);
  if (droppedLayouts > 0) fixes.push(`移除 ${droppedLayouts} 条指向非可视资源的布局引用`);

  const filledTranslations = fillTranslationItems(next);
  if (filledTranslations > 0) fixes.push(`${filledTranslations} 个多语言资源补上了默认条目`);

  const filledSlots = fillSlotItems(next);
  if (filledSlots > 0) fixes.push(`${filledSlots} 个槽位补上了微件引用`);

  await alignImageArraySizes(next, fixes);

  // 新增（2.1.1 修订）：图片格式与样式预览图引用归一化 —— 真机「重启 / 黑屏 / 6 MB」的两个直接原因。
  const formatFixes = normalizeImageFormats(next, fixes);
  if (formatFixes > 0) fixes.push(`共 ${formatFixes} 张图片改回 indexed8`);
  normalizeThemePreviewRefs(next, fixes);

  // 新增（2.1.1）：方形壁纸按可视区域裁切（真机「长按编辑闪方形界面」的根因）。
  // 修改（2.1.1 修订）：所有「超出画布」的图片都裁到可见区域 —— 单图 6 MB / 装包即重启的根因。
  changedAssets.push(...await cropImagesToCanvas(next, fixes));
  changedAssets.push(...await shrinkOversizedImageArrays(next, fixes));

  return { project: next, fixes, changedAssets, removedAssetPaths };
}
