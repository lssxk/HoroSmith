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
  normalizePath,
  refName,
  type Attributes,
  type ProjectAsset,
  type ResourceType,
  type WatchfaceProject,
  type WatchfaceResource,
} from "./model";
import { createProjectAssetFromBytes, PROJECT_PREVIEW_DIRECTORY } from "./projectIO";
import { normalizeDataSource } from "./dataSourceValue";

export interface ProjectRepairResult {
  project: WatchfaceProject;
  /** 每一条都是可以直接展示给用户的中文说明；为空表示工程没有问题。 */
  fixes: string[];
}

/** Layout@ref 允许引用的资源类型，直接取自格式规范，避免两处各写一份。 */
export const LAYOUT_REFERENCE_TYPES: readonly ResourceType[] =
  FORMAT_STRUCTURE.theme.child.fields.find((field) => field.key === "ref")?.referenceTypes ?? [];

const LAYOUT_REFERENCE_TYPE_SET = new Set<string>(LAYOUT_REFERENCE_TYPES);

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
      const src = normalizePath(resource.attrs.src ?? "");
      if (isUsableImagePath(project, src)) continue;
      const fallback = usableImagePaths(project)[0] ?? await ensurePlaceholderImage(project);
      if (!fallback) continue;
      resource.attrs.src = fallback;
      fixes.push(`${getResourceName(resource)}：缺少图片，已用 ${fallback} 补上（可在属性里换图）`);
      continue;
    }

    if (resource.type === "ImageArray") {
      const valid = resource.children.filter((child) => isUsableImagePath(project, child.attrs.src ?? ""));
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
 * 修复工程里由旧版本创建逻辑造成的结构问题。返回值里的 `project` 一定是新对象，
 * 未发生变化时内容与入参等价。
 */
export async function repairProject(project: WatchfaceProject): Promise<ProjectRepairResult> {
  const next = cloneProject(project);
  const fixes: string[] = [];

  const pruned = pruneProjectAttributes(next);
  if (pruned > 0) fixes.push(`去掉 ${pruned} 个「设备不支持、值又等于默认值」的多余属性`);

  const filledDefaults = fillRequiredDefaults(next);
  if (filledDefaults > 0) fixes.push(`补上 ${filledDefaults} 个必填但有默认值的属性`);

  // 新增（HoroSmith 2026-12-10，dev.14）：数据源写成 0x0811 / 小时 / TIMEHOUR 这类等价形式时，
  // 先归一化成规范写法再校验，否则导出会一直被「source 必须为指标名称…」拦住。
  normalizeDataSources(next, fixes);

  // 先补必填素材（会删掉无法修复的「附加文件」空壳），再清理引用了这些资源的布局。
  await fillMissingAssetReferences(next, fixes);

  const droppedLayouts = dropInvalidLayouts(next);
  if (droppedLayouts > 0) fixes.push(`移除 ${droppedLayouts} 条指向非可视资源的布局引用`);

  const filledTranslations = fillTranslationItems(next);
  if (filledTranslations > 0) fixes.push(`${filledTranslations} 个多语言资源补上了默认条目`);

  const filledSlots = fillSlotItems(next);
  if (filledSlots > 0) fixes.push(`${filledSlots} 个槽位补上了微件引用`);

  await alignImageArraySizes(next, fixes);

  return { project: next, fixes };
}
