/**
 * 新增文件（HoroSmith 2026-12-05，dev.5）：组件「所需素材」面板。
 *
 * 用户反馈两件事：
 * 1. 进度环 / 进度条 / 指针添加后一直显示「进度图片未设置」，但格式要求 ref 必须指一张 Image；
 * 2. 数字图片、区间图片、动画需要「图集」，却完全不知道图集该从哪里添加。
 *
 * 这个卡片把这两类需求都收进一个地方：
 * - 需要单张图：自动生成默认素材（尺寸按组件几何算）、从手机选、从素材库选、直接选已有 Image；
 * - 需要图集：多选图片后按文件名自然排序，一步生成 ImageArray 并自动绑定；
 *   也可以直接绑定项目里已有的 ImageArray。
 */
import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ImagePlus, Loader2, Smartphone, Sparkles, Type } from "lucide-react";
import {
  getResourceName,
  isImageAsset,
  refName,
  type ProjectAsset,
  type WatchfaceResource,
} from "../core/model";
import { useEditorStore } from "../store/editorStore";
import { filesFromPicked, importFilesToProject } from "../core/assetImport";
import { pickFilesFromDevice, toast } from "../core/fs/hostBridge";
import { writeResourceAssets } from "../core/projectIO";
import {
  createPointerAsset,
  createProgressAsset,
  imageArrayChildren,
  progressGeometry,
  pointerGeometry,
  sortPathsNaturally,
} from "../core/componentScaffold";
import { DigitAtlasMapping } from "./DigitAtlasMapping";
import { FontAtlasDialog } from "./dialogs/FontAtlasDialog";

const PROGRESS_TYPES = ["DataItemArcProgressBar", "DataItemLineProgressBar"];
const ARRAY_TYPES = ["DataItemImageNumber", "DataItemImageValues", "Sprite"];

function isProgressType(type: string): boolean {
  return PROGRESS_TYPES.includes(type);
}

function isArrayType(type: string): boolean {
  return ARRAY_TYPES.includes(type);
}

function arrayBaseName(type: string): string {
  if (type === "DataItemImageNumber") return "数字图集";
  if (type === "DataItemImageValues") return "区间图集";
  return "动画图集";
}

function arrayHint(type: string): string {
  if (type === "DataItemImageNumber") {
    return "帧序是 0、1…9、负号、小数点（10/11/12 帧）。导入后可以在下面逐个槽位核对并调整，也可以直接用字体生成。";
  }
  if (type === "DataItemImageValues") {
    return "图集顺序要与下方 Param 子项顺序一致，每张图对应一个区间。";
  }
  return "按文件名排序后的顺序就是播放顺序，帧数不限。";
}

export interface ComponentAssetsCardProps {
  resource: WatchfaceResource;
  projectDirectory: FileSystemDirectoryHandle | null;
}

export function ComponentAssetsCard({ resource, projectDirectory }: ComponentAssetsCardProps) {
  const project = useEditorStore((state) => state.project);
  const addResourceWithChildren = useEditorStore((state) => state.addResourceWithChildren);
  const addAsset = useEditorStore((state) => state.addAsset);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const updateResource = useEditorStore((state) => state.updateResource);
  const setSelection = useEditorStore((state) => state.setSelection);
  const [busy, setBusy] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  // 新增（dev.11）：TTF → 数字图集。
  const [fontAtlasOpen, setFontAtlasOpen] = useState(false);

  const images = useMemo<ProjectAsset[]>(
    () => Object.values(project.assets).filter(isImageAsset).sort((left, right) => left.path.localeCompare(right.path)),
    [project.assets],
  );
  const imageResources = useMemo(
    () => project.resources.filter((entry) => entry.type === "Image"),
    [project.resources],
  );
  const arrayResources = useMemo(
    () => project.resources.filter((entry) => entry.type === "ImageArray"),
    [project.resources],
  );

  const progress = isProgressType(resource.type);
  const array = isArrayType(resource.type);
  const primaryField = "ref";
  const currentRef = resource.attrs[primaryField] || "";
  const currentName = refName(currentRef);

  const currentImage = imageResources.find((entry) => getResourceName(entry) === currentName)
    ?? project.resources.find((entry) => entry.type === "Image" && getResourceName(entry) === currentName);
  const currentAsset = currentImage ? project.assets[currentImage.attrs.src ?? ""] : undefined;

  const currentArray = arrayResources.find((entry) => getResourceName(entry) === currentName);
  const firstFrameAsset = currentArray
    ? project.assets[currentArray.children[0]?.attrs.src ?? ""]
    : undefined;

  const geometry = progress
    ? progressGeometry(resource.attrs, resource.type === "DataItemArcProgressBar")
    : null;

  const selectSelf = () => setSelection({ kind: "resource", resourceId: resource.id });

  const bindImagePath = (path: string, field = primaryField) => {
    const state = useEditorStore.getState();
    const existing = state.project.resources.find((entry) => entry.type === "Image" && entry.attrs.src === path);
    let name = existing ? getResourceName(existing) : "";
    if (!existing) {
      const fileName = path.split("/").at(-1)?.replace(/\.[^.]+$/, "") || "素材";
      const id = state.addResource("Image", { src: path, name: fileName });
      const created = useEditorStore.getState().project.resources.find((entry) => entry.id === id);
      name = created ? getResourceName(created) : "";
    }
    if (!name) {
      toast("素材绑定失败，请重试");
      return;
    }
    useEditorStore.getState().updateResource(resource.id, field, `@${name}`);
    selectSelf();
  };

  const persistAsset = async (asset: ProjectAsset) => {
    addAsset(asset);
    if (!projectDirectory) return;
    try {
      await writeResourceAssets(projectDirectory, [asset]);
    } catch (error) {
      toast(`素材已加入工程，但写入手机目录失败：${error instanceof Error ? error.message : "未知错误"}`);
    }
  };

  const generateImage = async (field = "ref") => {
    setBusy(field === "bg" ? "正在生成背景素材…" : "正在生成默认素材…");
    try {
      const state = useEditorStore.getState();
      const color = field === "bg" ? "#3f454d" : field === "indicatorImage" ? "#f5a623" : "#ffffff";
      let asset: ProjectAsset;
      if (resource.type === "DataItemPointer") {
        asset = await createPointerAsset(state.project, color);
      } else {
        asset = await createProgressAsset(
          state.project,
          resource.attrs,
          resource.type === "DataItemArcProgressBar",
          color,
        );
      }
      await persistAsset(asset);
      bindImagePath(asset.path, field);
      if (resource.type === "DataItemPointer" && field === "ref") {
        const pivot = pointerGeometry();
        updateResource(resource.id, "pivotX", String(pivot.pivotX));
        updateResource(resource.id, "pivotY", String(pivot.pivotY));
        if (!resource.attrs.angleRange) updateResource(resource.id, "angleRange", "360");
      }
      toast(`已生成素材并绑定，可在画布上看到组件了`);
      selectSelf();
    } catch (error) {
      toast(error instanceof Error ? error.message : "生成素材失败");
    } finally {
      setBusy(null);
    }
  };

  const importSingle = async (field = "ref") => {
    setBusy("正在打开手机文件选择器…");
    try {
      const picked = await pickFilesFromDevice({ mime: "image/*" });
      if (!picked || picked.length === 0) {
        setBusy(null);
        return;
      }
      setBusy(`正在导入 ${picked.length} 个文件…`);
      const result = await importFilesToProject({
        project: useEditorStore.getState().project,
        files: filesFromPicked(picked),
        directory: projectDirectory,
      });
      if (result.paths.length === 0) {
        toast("没有可导入的图片");
        setBusy(null);
        return;
      }
      replaceAssetLibrary(result.assets, result.folders);
      bindImagePath(result.paths[0]!, field);
      toast("图片已绑定到这个组件");
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入失败");
    } finally {
      setBusy(null);
    }
  };

  const importAtlas = async () => {
    setBusy("正在打开手机文件选择器…");
    try {
      const picked = await pickFilesFromDevice({ mime: "image/*", multiple: true });
      if (!picked || picked.length === 0) {
        setBusy(null);
        return;
      }
      setBusy(`正在导入 ${picked.length} 张图片…`);
      const result = await importFilesToProject({
        project: useEditorStore.getState().project,
        files: filesFromPicked(picked),
        directory: projectDirectory,
      });
      if (result.paths.length === 0) {
        toast("没有可导入的图片");
        setBusy(null);
        return;
      }
      replaceAssetLibrary(result.assets, result.folders);
      const ordered = sortPathsNaturally(result.paths);
      const arrayId = addResourceWithChildren(
        "ImageArray",
        { name: arrayBaseName(resource.type) },
        imageArrayChildren(ordered),
      );
      const created = useEditorStore.getState().project.resources.find((entry) => entry.id === arrayId);
      if (!created) {
        toast("图集创建失败");
        setBusy(null);
        return;
      }
      updateResource(resource.id, "ref", `@${getResourceName(created)}`);
      selectSelf();
      // 修复（dev.11）：导入后直接告诉用户「哪张图 = 哪个数字」，并可一键按文件名重排。
      const auto = resource.type === "DataItemImageNumber"
        ? `；下面「帧序」里可以核对/调整每张图对应的数字`
        : "";
      toast(`已生成 ${ordered.length} 帧图集，并绑定到组件${auto}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入图集失败");
    } finally {
      setBusy(null);
    }
  };

  const bindImageResource = (name: string, field = "ref") => {
    if (!name) return;
    updateResource(resource.id, field, `@${name}`);
    selectSelf();
    toast("已绑定素材");
  };

  const bindArrayResource = (name: string) => {
    if (!name) return;
    updateResource(resource.id, "ref", `@${name}`);
    selectSelf();
    toast("已绑定图集");
  };

  const missing = array ? !currentArray : !currentAsset;

  return (
    <section className="inspector-card component-assets-card">
      <div className="inspector-card-header">
        <span className="card-title-text">{array ? "所需图集" : "所需素材"}</span>
        {array ? (
          <span className={`ca-badge${missing ? " is-missing" : " is-ok"}`}>
            {missing ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
            {missing ? "未绑定" : `${currentArray?.children.length ?? 0} 帧`}
          </span>
        ) : (
          <span className={`ca-badge${missing ? " is-missing" : " is-ok"}`}>
            {missing ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
            {missing ? "缺图片" : "已准备"}
          </span>
        )}
      </div>
      <div className="inspector-card-body">
        <div className="ca-preview-row">
          <div className="ca-preview">
            {array ? (
              firstFrameAsset ? <img src={firstFrameAsset.url} alt="" /> : <span>图集</span>
            ) : currentAsset ? (
              <img src={currentAsset.url} alt="" />
            ) : (
              <span>无</span>
            )}
          </div>
          <div className="ca-meta">
            {array ? (
              currentArray ? (
                <>
                  <strong>@{getResourceName(currentArray)}</strong>
                  <small>{currentArray.children.length} 帧，按顺序取图</small>
                </>
              ) : (
                <small>还没有图集。选一组图片，按文件名顺序自动生成。</small>
              )
            ) : currentImage ? (
              <>
                <strong>@{getResourceName(currentImage)}</strong>
                <small>{currentImage.attrs.src?.split("/").at(-1) ?? "素材"}</small>
              </>
            ) : (
              <small>
                {progress
                  ? "进度条需要一张图片着色，图上被遮罩的部分才会显示。"
                  : "指针需要一张图片围绕轴点旋转。"}
              </small>
            )}
            {geometry ? (
              <small className="ca-geometry">当前几何 {geometry.width}×{geometry.height} px</small>
            ) : null}
          </div>
        </div>

        {missing ? (
          <p className="ca-warning">
            <AlertTriangle size={13} />
            {array
              ? "缺少图集时组件不会显示，也无法通过编译。"
              : progress
                ? "缺少图片时组件不会显示。可以一键生成白色素材，再替换成自己的图片。"
                : "缺少图片时组件不会显示。建议用透明底、竖直方向的细长 PNG。"}
          </p>
        ) : null}

        {array ? (
          <>
            <p className="inspector-hint">{arrayHint(resource.type)}</p>
            <button type="button" className="mv-primary-btn" disabled={busy !== null} onClick={() => { void importAtlas(); }}>
              {busy ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
              {busy ?? "从手机选图集（可多选）"}
            </button>
            {resource.type === "DataItemImageNumber" ? (
              <button type="button" className="mv-ghost-btn" onClick={() => setFontAtlasOpen(true)}>
                <Type size={16} />用 TTF 字体生成（可自定义颜色）
              </button>
            ) : null}
            {arrayResources.length > 0 ? (
              <div className="ca-select-row">
                <span>或选择已有图集</span>
                <select value={currentName} onChange={(event) => bindArrayResource(event.target.value)}>
                  <option value="">选择…</option>
                  {arrayResources.map((entry) => {
                    const name = getResourceName(entry);
                    return <option key={entry.id} value={name}>{name}（{entry.children.length} 帧）</option>;
                  })}
                </select>
              </div>
            ) : null}
            {resource.type === "DataItemImageValues" ? (
              <p className="inspector-hint">绑定后记得在下方「子项」里按同样的顺序添加 Param 阈值。</p>
            ) : null}
            {resource.type === "DataItemImageNumber" && currentArray ? (
              <DigitAtlasMapping resource={resource} array={currentArray} />
            ) : null}
          </>
        ) : (
          <>
            <button type="button" className="mv-primary-btn" disabled={busy !== null} onClick={() => { void generateImage(); }}>
              {busy ? <Loader2 size={16} className="spin" /> : <ImagePlus size={16} />}
              {busy ?? (progress ? "自动生成默认进度素材" : "自动生成默认指针素材")}
            </button>
            <button type="button" className="mv-ghost-btn" disabled={busy !== null} onClick={() => { void importSingle(); }}>
              <Smartphone size={16} />从手机选一张
            </button>
            <button
              type="button"
              className="mv-ghost-btn"
              onClick={() => {
                if (images.length === 0) {
                  toast("素材库还是空的，先用上面的按钮从手机导入");
                  return;
                }
                setLibraryOpen((open) => !open);
              }}
            >
              {libraryOpen ? "收起素材库" : `从素材库选择（${images.length}）`}
            </button>
            {libraryOpen ? (
              <div className="mv-asset-grid">
                {images.map((asset) => (
                  <button
                    key={asset.path}
                    type="button"
                    className={`mv-asset-tile${asset.path === currentImage?.attrs.src ? " is-active" : ""}`}
                    onClick={() => {
                      bindImagePath(asset.path);
                      setLibraryOpen(false);
                    }}
                  >
                    <img src={asset.url} alt="" loading="lazy" />
                    <span>{asset.path.split("/").at(-1)}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {progress ? (
              <details className="ca-optional">
                <summary>背景底轨 / 指示点（可选）</summary>
                <p className="inspector-hint">底轨是整条进度条的背景图；指示点会在进度末端显示。</p>
                {(["bg", "indicatorImage"] as const).map((field) => {
                  const label = field === "bg" ? "背景底轨" : "指示点";
                  const value = resource.attrs[field] || "";
                  return (
                    <div className="ca-optional-row" key={field}>
                      <span>{label}</span>
                      <div className="ca-optional-actions">
                        <button type="button" disabled={busy !== null} onClick={() => { void generateImage(field); }}>
                          生成默认
                        </button>
                        <button type="button" disabled={busy !== null} onClick={() => { void importSingle(field); }}>
                          从手机选
                        </button>
                        <select value={refName(value)} onChange={(event) => bindImageResource(event.target.value, field)}>
                          <option value="">无</option>
                          {imageResources.map((entry) => {
                            const name = getResourceName(entry);
                            return <option key={entry.id} value={name}>@{name}</option>;
                          })}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </details>
            ) : null}

            {imageResources.length > 0 ? (
              <details className="ca-optional">
                <summary>高级：直接选择已有图片资源</summary>
                <select
                  className="ts-select"
                  value={currentName}
                  onChange={(event) => bindImageResource(event.target.value)}
                >
                  <option value="">选择…</option>
                  {imageResources.map((entry) => {
                    const name = getResourceName(entry);
                    return <option key={entry.id} value={name}>@{name}</option>;
                  })}
                </select>
              </details>
            ) : null}
          </>
        )}
      </div>
      <FontAtlasDialog
        open={fontAtlasOpen}
        targetResourceId={resource.id}
        arrayId={currentArray?.id ?? null}
        projectDirectory={projectDirectory}
        onClose={() => setFontAtlasOpen(false)}
        onGenerated={() => selectSelf()}
      />
    </section>
  );
}
