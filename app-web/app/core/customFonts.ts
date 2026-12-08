/**
 * 新增文件（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：让文字组件可以用**用户自己导入的 TTF/OTF**。
 *
 * 格式事实（`docs/format/payload-field-map.md` §3）：
 *   `DataItemText` 的 `fontId` 只是**手表内置字体编号**（misanslatin / misans / notosans…），
 *   `resource.bin` 里没有「打包字体文件」的位置 —— 所以手表端渲染文字用的是它自己的字体，
 *   第三方 TTF 装不进去。这一点不能在 App 里假装做到了。
 *
 * 因此这里做的是两件真实可用的事：
 *   1. 把用户导入的字体存成工程素材（`fonts/*.ttf|otf`，随手表工程一起保存/迁移）；
 *   2. 在**编辑器预览**里真的用这个字体渲染文字（`FontFace` 注册 + 按资源名映射），
 *      这样排版、字宽、字号在手机上看到的就是用户字体，不会「预览一套、上线一套」。
 *
 * 映射存在 `description.editorFonts`（编辑器扩展字段，与既有的 `exportFileName` 同性质，
 * 不影响 resource.bin），形如 `{"标题":"fonts/标题.ttf"}` —— 用资源**名字**而不是 id，
 * 因为 id 每次解析 manifest 都会重新生成。
 */
import { getResourceName, normalizePath, type ProjectAsset, type WatchfaceProject } from "./model";

export const CUSTOM_FONT_DIRECTORY = "fonts";
const EDITOR_FONTS_KEY = "editorFonts";

export function isCustomFontAsset(asset: Pick<ProjectAsset, "path">): boolean {
  return /\.(ttf|otf)$/i.test(asset.path);
}

/** 工程里可用的自定义字体（按文件名排序）。 */
export function customFontAssets(project: Pick<WatchfaceProject, "assets">): ProjectAsset[] {
  return Object.values(project.assets)
    .filter(isCustomFontAsset)
    .sort((left, right) => left.path.localeCompare(right.path));
}

/** 资源名 → 字体素材路径。坏 JSON / 旧数据一律当空表，绝不让预览崩掉。 */
export function readEditorFonts(project: Pick<WatchfaceProject, "description">): Record<string, string> {
  const raw = project.description?.[EDITOR_FONTS_KEY];
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [name, path] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof name === "string" && name && typeof path === "string" && path) result[name] = normalizePath(path);
    }
    return result;
  } catch {
    return {};
  }
}

/** 写入/清除某个文字的字体选择，返回新的 `description.editorFonts` 字符串（空表时返回空串）。 */
export function withEditorFont(
  project: Pick<WatchfaceProject, "description">,
  resourceName: string,
  fontPath: string | undefined,
): string {
  const mapping = readEditorFonts(project);
  if (fontPath) mapping[resourceName] = normalizePath(fontPath);
  else delete mapping[resourceName];
  const keys = Object.keys(mapping);
  if (keys.length === 0) return "";
  return JSON.stringify(mapping);
}

/** 字体选择（给 UI 用）：返回该文字当前选中的字体素材路径。 */
export function editorFontOf(project: Pick<WatchfaceProject, "description">, resourceName: string): string | undefined {
  return readEditorFonts(project)[resourceName];
}

/** 稳定的 CSS 字体族名（同一路径总是得到同一个名字，避免反复注册）。 */
export function fontFamilyName(fontPath: string): string {
  const normalized = normalizePath(fontPath).toLowerCase();
  let hash = 0x811c9dc5;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `HorosmithFont_${(hash >>> 0).toString(36)}`;
}

/** 已注册的「资源名 → 字体族」表；`TextView` 用它决定预览字体。 */
const resourceFontFamilies = new Map<string, string>();

export function customFontFamilyForResource(resourceName: string): string | undefined {
  return resourceFontFamilies.get(resourceName);
}

export function __setResourceFontFamilyForTests(resourceName: string, family: string | undefined): void {
  if (family) resourceFontFamilies.set(resourceName, family);
  else resourceFontFamilies.delete(resourceName);
}

/** 浏览器环境才真正注册 FontFace；Node / vitest 下安全跳过。 */
const registeredFamilies = new Map<string, string>();

async function registerFontAsset(asset: ProjectAsset): Promise<string | null> {
  if (typeof FontFace === "undefined" || typeof document === "undefined") return null;
  const family = fontFamilyName(asset.path);
  if (registeredFamilies.has(asset.path)) return registeredFamilies.get(asset.path) ?? family;
  try {
    const buffer = await asset.blob.arrayBuffer();
    const face = new FontFace(family, buffer);
    await face.load();
    document.fonts.add(face);
    registeredFamilies.set(asset.path, family);
    return family;
  } catch {
    return null;
  }
}

/**
 * 按工程数据重建「资源名 → 字体族」映射，并把字体注册进文档。
 * 幂等：字体已经注册过就不再读字节；工程里没有自定义字体时是空操作。
 */
export async function preloadCustomFonts(project: Pick<WatchfaceProject, "assets" | "description" | "resources">): Promise<void> {
  const mapping = readEditorFonts(project);
  resourceFontFamilies.clear();
  const names = Object.keys(mapping);
  if (names.length === 0) return;
  const byName = new Map<string, string>();
  for (const resource of project.resources) {
    const name = getResourceName(resource);
    if (name) byName.set(name, name);
  }
  await Promise.all(names.map(async (resourceName) => {
    const path = mapping[resourceName];
    if (!path || !byName.has(resourceName)) return;
    const asset = project.assets[path];
    if (!asset || !isCustomFontAsset(asset)) return;
    const family = await registerFontAsset(asset);
    if (family) resourceFontFamilies.set(resourceName, family);
  }));
}

/** 导入字体后立刻生效（不等下一次 preload）。 */
export async function activateCustomFont(resourceName: string, asset: ProjectAsset): Promise<string | null> {
  const family = await registerFontAsset(asset);
  if (family) resourceFontFamilies.set(resourceName, family);
  return family;
}

/** 清除某个文字的字体映射（切回内置字体时用）。 */
export function deactivateCustomFont(resourceName: string): void {
  resourceFontFamilies.delete(resourceName);
}
