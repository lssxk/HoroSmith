/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-09：
 * 预览块按 9 份真实样本改为 326×326 indexed8；预览生成失败改用纯色兜底
 * 上游：vendor/VelaWatchFaceEditor/src/components/previewImages.tsx；改动明细见 app-web/MODIFICATIONS.md。
 */

import { createRoot, type Root } from "react-dom/client";
import {
  createId,
  getDeviceDefinition,
  getResourceName,
  refName,
  type WatchfacePreviewContext,
  type WatchfaceProject,
} from "../core/model";
import { ResourceRenderer } from "./ResourceRenderer";
import { layoutAnchorTransform } from "./CanvasStage";

export interface ThemePreviewImage {
  themeId: string;
  resourceName: string;
  fileName: string;
  blob: Blob;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").trim();
}

function inlineStyles(source: Element, target: Element): void {
  if (!("style" in target)) return;
  const computed = window.getComputedStyle(source);
  const style = (target as HTMLElement | SVGElement).style;
  if (!style) return;
  for (const property of Array.from(computed)) {
    style.setProperty(property, computed.getPropertyValue(property));
  }
}

async function imageToDataUrl(image: HTMLImageElement): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建 2D 上下文");
  context.drawImage(image, 0, 0);
  return canvas.toDataURL("image/png");
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("读取 Blob 失败"));
      }
    };
    reader.onerror = () => reject(reader.error || new Error("读取 Blob 失败"));
    reader.readAsDataURL(blob);
  });
}

async function cloneWithStyles(source: HTMLElement, blobToDataUrlMap: Map<string, string>): Promise<HTMLElement> {
  const clone = source.cloneNode(true) as HTMLElement;
  const stack: Array<[Element, Element]> = [[source, clone]];
  while (stack.length > 0) {
    const [origin, copy] = stack.pop()!;
    inlineStyles(origin, copy);
    if (origin instanceof HTMLCanvasElement) {
      const image = document.createElement("img");
      image.src = origin.toDataURL();
      image.alt = "";
      copy.replaceWith(image);
      continue;
    }
    if (origin instanceof HTMLImageElement) {
      const image = copy as HTMLImageElement;
      const src = origin.currentSrc || origin.src;
      if (blobToDataUrlMap.has(src)) {
        image.src = blobToDataUrlMap.get(src)!;
      } else {
        image.src = await imageToDataUrl(origin).catch(() => src);
      }
      image.alt = "";
      continue;
    }
    const tagName = origin.tagName.toLowerCase();
    if (tagName === "image") {
      const href = origin.getAttribute("href") || origin.getAttribute("xlink:href") || "";
      if (href && blobToDataUrlMap.has(href)) {
        const replacement = blobToDataUrlMap.get(href)!;
        copy.setAttribute("href", replacement);
        if (copy.hasAttribute("xlink:href")) {
          copy.setAttribute("xlink:href", replacement);
        }
      }
    }
    const originChildren = Array.from(origin.children);
    const copyChildren = Array.from(copy.children);
    for (let index = 0; index < originChildren.length; index += 1) {
      if (copyChildren[index]) stack.push([originChildren[index], copyChildren[index]]);
    }
  }
  return clone;
}

function clipRoundedRect(context: CanvasRenderingContext2D, width: number, height: number, radius: number): void {
  context.beginPath();
  context.moveTo(radius, 0);
  context.lineTo(width - radius, 0);
  context.quadraticCurveTo(width, 0, width, radius);
  context.lineTo(width, height - radius);
  context.quadraticCurveTo(width, height, width - radius, height);
  context.lineTo(radius, height);
  context.quadraticCurveTo(0, height, 0, height - radius);
  context.lineTo(0, radius);
  context.quadraticCurveTo(0, 0, radius, 0);
  context.closePath();
  context.clip();
}

/**
 * 新增（HoroSmith 2026-12-09，2.0.0-dev.12）：预览块尺寸。
 *
 * 实测 9 份真实 O62 表盘包（sample1~3、third/ext-01~05、真机 ext-04），预览块**全部**是
 * 326×326 的 indexed8：官方与第三方打包器都按这个尺寸写缩略图。此前我们按画布尺寸（464×464）
 * 生成预览，尺寸与样本不一致；现在统一缩到 326（小屏机型取画布短边，不放大）。
 */
export const PREVIEW_MAX_SIDE = 326;

async function fitPreviewBlob(blob: Blob, target: number): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = target;
    canvas.height = target;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建 2D 上下文");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, target, target);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("预览图缩放失败"))), "image/png"));
  } finally {
    bitmap.close();
  }
}

async function nodeToPng(
  node: HTMLElement,
  width: number,
  height: number,
  cornerRadius: number,
  blobToDataUrlMap: Map<string, string>,
): Promise<Blob> {
  const clone = await cloneWithStyles(node, blobToDataUrlMap);
  let markup = new XMLSerializer().serializeToString(clone);
  for (const [blobUrl, dataUrl] of blobToDataUrlMap.entries()) {
    markup = markup.replaceAll(blobUrl, dataUrl);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">${markup}</div></foreignObject></svg>`;
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("预览图渲染失败"));
    image.src = dataUrl;
  });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建 2D 上下文");
  clipRoundedRect(context, width, height, cornerRadius);
  context.drawImage(image, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG 导出失败"))), "image/png");
  });
}

export function applyThemePreviews(
  current: WatchfaceProject,
  previews: ThemePreviewImage[],
): WatchfaceProject {
  if (previews.length === 0) return current;
  const resources = [...current.resources];
  const assets = { ...current.assets };
  const themes = current.themes.map((theme) => ({ ...theme, attrs: { ...theme.attrs } }));

  for (const preview of previews) {
    const theme = themes.find((entry) => entry.id === preview.themeId);
    if (!theme) continue;
    const resourceName = preview.resourceName;
    const assetPath = `_preview/${preview.fileName}`;
    const previous = assets[assetPath];
    if (previous && previous.url.startsWith("blob:")) {
      URL.revokeObjectURL(previous.url);
    }
    assets[assetPath] = {
      path: assetPath,
      blob: preview.blob,
      url: URL.createObjectURL(preview.blob),
      width: Math.min(Math.min(current.canvas.width, current.canvas.height), PREVIEW_MAX_SIDE),
      height: Math.min(Math.min(current.canvas.width, current.canvas.height), PREVIEW_MAX_SIDE),
      imageMetadataLoaded: true,
    };
    const existingIndex = resources.findIndex((entry) => entry.type === "Image" && entry.attrs.name === resourceName);
    if (existingIndex >= 0) {
      resources[existingIndex] = {
        ...resources[existingIndex],
        // 修改（2026-12-09，2.0.0-dev.12）：预览图改用 indexed8 —— 真实样本里预览块一律是
        // formatCode 0x10（indexed8）+ 1024 字节 BGRA 调色板，RGBA32 预览没有样本支撑且体积 ×4。
        attrs: { ...resources[existingIndex].attrs, src: assetPath, format: "indexed8", compressMethod: "RLEReversed" },
      };
    } else {
      resources.push({
        id: createId("resource"),
        type: "Image",
        // 修改（2026-12-09，2.0.0-dev.12）：同上，预览图用 indexed8
        attrs: { name: resourceName, src: assetPath, compressMethod: "RLEReversed", format: "indexed8", recolorEnable: "false" },
        children: [],
      });
    }
    theme.attrs.preview = `@${resourceName}`;
  }

  const assetFolders = current.assetFolders.includes("_preview")
    ? current.assetFolders
    : [...current.assetFolders, "_preview"];
  return { ...current, resources, assets, themes, assetFolders };
}

export async function generateThemePreviews(
  project: WatchfaceProject,
  targetThemeIds?: string[],
): Promise<ThemePreviewImage[]> {
  const targetThemes = targetThemeIds && targetThemeIds.length > 0
    ? project.themes.filter((theme) => targetThemeIds.includes(theme.id))
    : project.themes;

  if (targetThemes.length === 0) return [];

  const width = project.canvas.width;
  const height = project.canvas.height;
  const cornerRadius = getDeviceDefinition(project.device).display.cornerRadius;
  const now = new Date();
  const preview: WatchfacePreviewContext = { color: "", elapsedMs: 0, temperatureUnit: "celsius", metrics: {} };

  const blobToDataUrlMap = new Map<string, string>();
  await Promise.all(
    Object.values(project.assets).map(async (asset) => {
      const targetBlob = asset.previewBlob ?? asset.blob;
      if (targetBlob && asset.url) {
        try {
          const dataUrl = await blobToDataUrl(targetBlob);
          blobToDataUrlMap.set(asset.url, dataUrl);
        } catch {
          // 容错处理
        }
      }
    }),
  );

  const container = document.createElement("div");
  container.style.cssText = `position: fixed; left: -100000px; top: 0; width: ${width}px; height: ${height}px; pointer-events: none; z-index: -1;`;
  document.body.appendChild(container);

  let root: Root | null = null;
  try {
    root = createRoot(container);
    root.render(
      <div>
        {targetThemes.map((theme) => (
          <div
            className="watchface-stage preview-stage"
            key={theme.id}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width,
              height,
              backgroundColor: theme.attrs.bgColor || "#000000",
            }}
          >
            {theme.layouts.map((layout) => {
              const resourceName = refName(layout.attrs.ref);
              const resource = project.resources.find((entry) => getResourceName(entry) === resourceName);
              const align = resource?.attrs.align;
              const anchor = layoutAnchorTransform(align, resource?.type);
              return (
                <div
                  className="layout-node"
                  key={layout.id}
                  style={{
                    position: "absolute",
                    left: Number(layout.attrs.x || 0),
                    top: Number(layout.attrs.y || 0),
                    transform: anchor,
                  }}
                >
                  <ResourceRenderer project={project} resource={resource} resourceName={resourceName} now={now} preview={preview} />
                </div>
              );
            })}
          </div>
        ))}
      </div>,
    );

    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await document.fonts.ready;
    await Promise.all([
      ...Array.from(container.querySelectorAll("img")).map((image) => image.decode().catch(() => undefined)),
      new Promise<void>((resolve) => setTimeout(resolve, 50)),
    ]);

    const stages = Array.from(container.querySelectorAll<HTMLElement>(".preview-stage"));
    const results: ThemePreviewImage[] = [];
    for (let index = 0; index < targetThemes.length; index += 1) {
      const theme = targetThemes[index];
      const stage = stages[index];
      if (!theme || !stage) continue;
      const themeName = theme.attrs.name?.trim() || (theme.attrs.type === "AOD" ? "息屏" : `主题${index + 1}`);
      const kind = theme.attrs.type === "AOD" ? "aod" : "normal";
      const resourceName = `_preview_${sanitizeFileName(themeName)}_${kind}`;
      const fileName = `${resourceName}.png`;
      const fullSize = await nodeToPng(stage, width, height, cornerRadius, blobToDataUrlMap);
      const target = Math.min(Math.min(width, height), PREVIEW_MAX_SIDE);
      results.push({
        themeId: theme.id,
        resourceName,
        fileName,
        blob: target === Math.min(width, height) ? fullSize : await fitPreviewBlob(fullSize, target),
      });
    }
    return results;
  } finally {
    root?.unmount();
    container.remove();
  }
}
