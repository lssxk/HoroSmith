/**
 * 新增文件（HoroSmith 2026-12-05，dev.5）：添加组件时自动准备默认素材。
 *
 * 格式要求进度条/指针/数字图片必须引用图片资源，否则组件不显示、导出也会被校验拦住。
 * 手机用户点「添加组件」时不应该先研究素材系统，所以这里按类型把默认素材一次配好：
 * - 进度环 / 进度条 / 指针 → 生成白色 PNG，建 Image 资源并绑定 ref；
 * - 数字图片 → 生成 0-9、小数点、负号的数字图集，建 ImageArray 并绑定 ref。
 * 之后用户可以在属性面板整套替换。
 */
import { useEditorStore } from "../store/editorStore";
import { getResourceName, type Attributes, type ProjectAsset, type ResourceType } from "./model";
import {
  compareAssetNames,
  createDefaultFrameAsset,
  createDigitAtlasAssets,
  createPointerAsset,
  createProgressAsset,
  createSolidPngBytes,
  imageArrayChildren,
  pointerGeometry,
  uniqueAssetPath,
} from "./componentScaffold";
import { createProjectAssetFromBytes, writeResourceAssets } from "./projectIO";
import { toast } from "./fs/hostBridge";

const IMAGE_COMPONENTS = new Set<ResourceType>(["DataItemArcProgressBar", "DataItemLineProgressBar", "DataItemPointer"]);
const ATLAS_COMPONENTS = new Set<ResourceType>(["DataItemImageNumber", "DataItemImageValues", "Sprite"]);

export function componentNeedsDefaultAssets(type: ResourceType): boolean {
  return IMAGE_COMPONENTS.has(type) || ATLAS_COMPONENTS.has(type);
}

function selectLayoutOf(resourceId: string): void {
  const state = useEditorStore.getState();
  const resource = state.project.resources.find((entry) => entry.id === resourceId);
  if (!resource) return;
  const theme = state.project.themes.find((entry) => entry.id === state.selectedThemeId);
  const layout = theme?.layouts.find((entry) => entry.attrs.ref === `@${getResourceName(resource)}`);
  if (layout) state.setSelection({ kind: "layout", themeId: state.selectedThemeId, layoutId: layout.id });
}

async function persistAssets(assets: ProjectAsset[], directory: FileSystemDirectoryHandle | null): Promise<void> {
  if (assets.length === 0) return;
  const state = useEditorStore.getState();
  const folders = new Set(state.project.assetFolders);
  for (const asset of assets) {
    const parts = asset.path.split("/");
    parts.pop();
    for (let index = 1; index <= parts.length; index += 1) folders.add(parts.slice(0, index).join("/"));
  }
  state.replaceAssetLibrary({ ...state.project.assets, ...Object.fromEntries(assets.map((asset) => [asset.path, asset])) }, [...folders].sort());
  if (!directory) return;
  try {
    await writeResourceAssets(directory, assets);
  } catch (error) {
    toast(`素材已加入工程，但写入手机目录失败：${error instanceof Error ? error.message : "未知错误"}`);
  }
}

export interface AddComponentOptions {
  projectDirectory?: FileSystemDirectoryHandle | null;
  /**
   * 新增（HoroSmith 2026-12-10，dev.14）：创建时一起写进去的属性。
   * 手机端「添加组件」用它把「数字时间」直接建成小时 / 分钟 / 秒，不再让用户建完再去属性里找数据源。
   */
  attrs?: Attributes;
  /**
   * 新增（HoroSmith 2026-12-07，2.1.1）：是否自动生成并绑定默认素材。
   *
   * 真机反馈：点「数字时间」就自动铺一套数字图，用户想用自己的图时还得先删掉。
   * 手机端添加时间组件现在会先弹属性菜单，由用户选「自动配素材」；
   * 设为 false 时只建组件本身，数字图 / 指针图之后在属性面板里选或生成。
   */
  autoAssets?: boolean;
  /** 自动生成的素材颜色（数字图 / 指针图），默认白色。 */
  assetColor?: string;
}

/**
 * 新建组件并放到当前样式的画布中心；需要素材的类型会自动生成默认素材。
 * 返回资源 id。
 */
export async function addComponentWithDefaults(
  type: ResourceType,
  options: AddComponentOptions = {},
): Promise<string> {
  const directory = options.projectDirectory ?? null;
  const resourceId = useEditorStore.getState().addResourceToCanvas(type, options.attrs);
  const resource = useEditorStore.getState().project.resources.find((entry) => entry.id === resourceId);
  if (!resource) throw new Error("组件创建失败");

  if (options.autoAssets === false) {
    selectLayoutOf(resourceId);
    return resourceId;
  }

  if (IMAGE_COMPONENTS.has(type)) {
    const state = useEditorStore.getState();
    const color = options.assetColor ?? "#ffffff";
    const asset = type === "DataItemPointer"
      ? await createPointerAsset(state.project, color)
      : await createProgressAsset(state.project, resource.attrs, type === "DataItemArcProgressBar", color);
    await persistAssets([asset], directory);
    const imageId = useEditorStore.getState().addResource("Image", {
      src: asset.path,
      name: type === "DataItemPointer" ? "指针素材" : "进度条素材",
    });
    const image = useEditorStore.getState().project.resources.find((entry) => entry.id === imageId);
    if (!image) throw new Error("素材资源创建失败");
    useEditorStore.getState().updateResource(resourceId, "ref", `@${getResourceName(image)}`);
    if (type === "DataItemPointer") {
      const pivot = pointerGeometry();
      useEditorStore.getState().updateResource(resourceId, "pivotX", String(pivot.pivotX));
      useEditorStore.getState().updateResource(resourceId, "pivotY", String(pivot.pivotY));
      /**
       * 新增（HoroSmith 2026-12-07，2.1.1）：指针先把「轴点」摆到画布中心。
       *
       * 指针在格式里是「图片 + 轴点 + 角度」，添加到画布时如果按 0×0 占位尺寸居中，
       * 12×140 的指针会以左上角落在画布中心，轴点跑到右下 —— 旋转起来明显不对。
       * 这里按 pivot 反推 Layout，让轴点正好在画布中心，用户只需要调角度/长度。
       */
      const themeId = useEditorStore.getState().selectedThemeId;
      const currentName = useEditorStore.getState().project.resources.find((entry) => entry.id === resourceId)?.attrs.name;
      const theme = useEditorStore.getState().project.themes.find((entry) => entry.id === themeId);
      const targetLayout = theme?.layouts.find((entry) => {
        const name = entry.attrs.ref.startsWith("@") ? entry.attrs.ref.slice(1) : entry.attrs.ref;
        return Boolean(currentName) && name === currentName;
      });
      if (targetLayout) {
        const canvas = useEditorStore.getState().project.canvas;
        useEditorStore.getState().updateLayout(themeId, targetLayout.id, {
          x: String(Math.round(canvas.width / 2 - pivot.pivotX)),
          y: String(Math.round(canvas.height / 2 - pivot.pivotY)),
        });
      }
    }
  } else if (ATLAS_COMPONENTS.has(type)) {
    if (type === "DataItemImageNumber") {
      const atlas = await createDigitAtlasAssets(useEditorStore.getState().project, { color: options.assetColor });
      await persistAssets(atlas.assets, directory);
      const arrayId = useEditorStore.getState().addResourceWithChildren(
        "ImageArray",
        { name: "数字图集" },
        imageArrayChildren(atlas.paths),
      );
      const array = useEditorStore.getState().project.resources.find((entry) => entry.id === arrayId);
      if (!array) throw new Error("图集创建失败");
      useEditorStore.getState().updateResource(resourceId, "ref", `@${getResourceName(array)}`);
    } else {
      const frame = await createDefaultFrameAsset(useEditorStore.getState().project);
      await persistAssets([frame], directory);
      const arrayId = useEditorStore.getState().addResourceWithChildren(
        "ImageArray",
        { name: type === "Sprite" ? "动画图集" : "区间图集" },
        imageArrayChildren([frame.path]),
      );
      const array = useEditorStore.getState().project.resources.find((entry) => entry.id === arrayId);
      if (!array) throw new Error("图集创建失败");
      useEditorStore.getState().updateResource(resourceId, "ref", `@${getResourceName(array)}`);
      if (type === "Sprite" && !useEditorStore.getState().project.resources.find((entry) => entry.id === resourceId)?.attrs.interval) {
        useEditorStore.getState().updateResource(resourceId, "interval", "80");
      }
    }
  }

  selectLayoutOf(resourceId);
  return resourceId;
}

/**
 * 新增（HoroSmith 2026-12-07，dev.9）：必填素材属性的资源类型。
 *
 * `Image` 必须有 `src`、`File` 必须有 `filename`、`ImageArray` 至少一张子图 —— 这是格式硬要求。
 * 旧版「添加资源」只 push 一个空壳，于是导出被
 * `缺少必填属性 src` / `ImageArray 至少需要一张图片` / `缺少必填属性 filename` 拦住。
 */
const ASSET_RESOURCE_TYPES = new Set<ResourceType>(["Image", "ImageArray", "File"]);

export function resourceNeedsAsset(type: ResourceType): boolean {
  return ASSET_RESOURCE_TYPES.has(type);
}

function isPreviewAsset(path: string): boolean {
  return path.startsWith("_preview/");
}

/** 工程里可直接当图片用的素材（排除预览块 / 占位图）。 */
export function availableImageAssets(project: { assets: Record<string, ProjectAsset> }): string[] {
  return Object.keys(project.assets)
    .filter((path) => /\.png$/i.test(path) && !isPreviewAsset(path) && !path.startsWith("_generated/") && !path.startsWith("generated/"))
    .sort(compareAssetNames);
}

/** 工程里可当「附加文件」用的素材（非图片、非预览块）。 */
export function availableFileAssets(project: { assets: Record<string, ProjectAsset> }): string[] {
  return Object.keys(project.assets)
    .filter((path) => !/\.png$/i.test(path) && !isPreviewAsset(path))
    .sort(compareAssetNames);
}

/**
 * 新增（HoroSmith 2026-12-07，2.1.1）：建一个文字组件并写入它的数据源。
 *
 * 文字资源的数据源在 `Content` 子项上（不是资源自己的属性），所以「星期 / 年 / 月 / 日」
 * 不能只传 attrs，必须建完再改子项；这里集中一处，手机添加页与以后的预设共用。
 */
export function addTextComponentWithSource(source: string, attrs: Attributes): string {
  const resourceId = useEditorStore.getState().addResourceToCanvas("DataItemText", attrs);
  const resource = useEditorStore.getState().project.resources.find((entry) => entry.id === resourceId);
  const child = resource?.children[0];
  if (child) useEditorStore.getState().updateChild(resourceId, child.id, "source", source);
  return resourceId;
}

/**
 * 「添加资源」里点 Image / ImageArray / File 时，一次性把必填素材配好。
 *
 * - Image：用工程里已有的图片；一张图片都没有时生成白色占位图（和进度条默认素材同一套逻辑）；
 * - ImageArray：先建图集再补一张子图，保证不为空；
 * - File：只接受已有文件素材（安装时会被释放到手表，凭空生成内容比报错更危险）。
 * 返回值是资源 id；无法创建时抛出可直接展示的中文错误。
 */
export async function addResourceWithAsset(
  type: ResourceType,
  options: AddComponentOptions = {},
): Promise<string> {
  const directory = options.projectDirectory ?? null;
  const state = useEditorStore.getState();

  if (type === "File") {
    const candidates = availableFileAssets(state.project);
    if (candidates.length === 0) {
      throw new Error("工程里还没有文件素材：请先在素材页导入 .bin / .lua / .txt 等文件，再添加「附加文件」");
    }
    const resourceId = state.addResource("File", { filename: candidates[0]! });
    toast(`已创建附加文件，指向 ${candidates[0]}；可在属性里更换`);
    return resourceId;
  }

  let imagePath = availableImageAssets(state.project)[0] ?? "";
  if (!imagePath) {
    const bytes = await createSolidPngBytes(64, 64, "#ffffff");
    const path = uniqueAssetPath(state.project, "generated/placeholder.png");
    const asset = await createProjectAssetFromBytes(path, bytes);
    await persistAssets([asset], directory);
    imagePath = asset.path;
  }

  if (type === "Image") {
    const resourceId = state.addResourceToCanvas("Image", { src: imagePath });
    toast(`已添加图片，使用 ${imagePath}；可在属性里更换`);
    return resourceId;
  }

  const resourceId = state.addResourceToCanvas("ImageArray");
  useEditorStore.getState().addChild(resourceId, { src: imagePath });
  toast(`已添加图集，先用 ${imagePath} 作第一张图；可在属性里继续加图`);
  return resourceId;
}
