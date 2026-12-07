/**
 * 新增文件（HoroSmith 2026-12-05）：给「图片」组件选图。
 *
 * 之前 Image 的 src 是一个资产路径下拉框，手机上很难操作，用户反馈「不知道怎么给组件加图片」。
 * 这里换成：大预览 + 「从手机选一张」+「从素材库选择」九宫格，一步绑定。
 */
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Eraser, Image as ImageIcon, Layers3, Loader2, Smartphone, X } from "lucide-react";
import { getResourceName, isImageAsset, normalizePath, type ProjectAsset } from "../core/model";
import { useEditorStore } from "../store/editorStore";
import { filesFromPicked, importFilesToProject } from "../core/assetImport";
import { pickFilesFromDevice, toast } from "../core/fs/hostBridge";
import { dialogManager } from "../core/dialog";
import { deleteResourceFile } from "../core/projectIO";
import { BackgroundRemovalDialog } from "./BackgroundRemovalDialog";

export interface ImageSourcePickerProps {
  value: string | undefined;
  projectDirectory: FileSystemDirectoryHandle | null;
  onChange: (path: string) => void;
}

export function ImageSourcePicker({ value, projectDirectory, onChange }: ImageSourcePickerProps) {
  const project = useEditorStore((state) => state.project);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const removeAsset = useEditorStore((state) => state.removeAsset);
  const [busy, setBusy] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [removalOpen, setRemovalOpen] = useState(false);
  // 新增（dev.8）：同图集的素材默认折叠，点一下再展开。
  const [expandedAtlases, setExpandedAtlases] = useState<Set<string>>(() => new Set());

  const images = useMemo<ProjectAsset[]>(
    () => Object.values(project.assets).filter(isImageAsset).sort((left, right) => left.path.localeCompare(right.path)),
    [project.assets],
  );

  /**
   * 新增（HoroSmith 2026-12-06，dev.8）：一个数字图集就 12 张 PNG，素材库平铺时又长又难找。
   * 这里按引用它们的 ImageArray 分组：图集当成一个可展开的组，剩下的散图单独列。
   */
  const { atlases, looseImages } = useMemo(() => {
    const groups = project.resources
      .filter((resource) => resource.type === "ImageArray")
      .map((resource) => ({
        id: resource.id,
        name: getResourceName(resource) || "图集",
        members: resource.children.map((child) => normalizePath(child.attrs.src ?? "")).filter(Boolean),
      }))
      .map((group) => ({ ...group, assets: group.members.map((path) => project.assets[path]).filter((asset): asset is ProjectAsset => Boolean(asset)) }))
      .filter((group) => group.assets.length >= 2);
    const claimed = new Set(groups.flatMap((group) => group.members));
    return { atlases: groups, looseImages: images.filter((asset) => !claimed.has(asset.path)) };
  }, [images, project.assets, project.resources]);

  /** 新增（dev.8）：素材库里的图也能直接删（以前只能去文件页，手机上还摸不到删除按钮）。 */
  const deleteImageAsset = async (asset: ProjectAsset) => {
    const used = project.resources.some((resource) => resource.attrs.src === asset.path || resource.attrs.ref === `@${asset.path}` || resource.children.some((child) => child.attrs.src === asset.path));
    const ok = await dialogManager.confirm({
      title: "删除素材",
      message: used
        ? `${asset.path} 正在被资源引用，删除后组件会缺图。确定删除？`
        : `确定删除 ${asset.path}？`,
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      if (projectDirectory) await deleteResourceFile(projectDirectory, asset.path);
    } catch (error) {
      toast(`文件已从列表移除，但删除磁盘文件失败：${error instanceof Error ? error.message : "未知错误"}`);
    }
    removeAsset(asset.path);
    if (value === asset.path) onChange("");
    toast("已删除素材");
  };

  const renderTile = (asset: ProjectAsset) => (
    <div className={`mv-asset-tile${asset.path === value ? " is-active" : ""}`} key={asset.path}>
      <button
        type="button"
        className="mv-asset-tile-pick"
        onClick={() => {
          onChange(asset.path);
          setLibraryOpen(false);
          toast("图片已绑定到这个组件");
        }}
      >
        <img src={asset.url} alt="" loading="lazy" />
        <span>{asset.path.split("/").at(-1)}</span>
      </button>
      <button
        type="button"
        className="mv-asset-tile-delete"
        title="删除这张素材"
        onClick={() => { void deleteImageAsset(asset); }}
      >
        <X size={12} />
      </button>
    </div>
  );
  const current = value ? project.assets[value] : undefined;
  const removable = current ? /\.(png|jpe?g|webp|gif|bmp)$/i.test(current.path) : false;

  const importFromPhone = async () => {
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
      onChange(result.paths[0]!);
      toast("图片已绑定到这个组件");
      setBusy(null);
      setLibraryOpen(false);
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入失败");
      setBusy(null);
    }
  };

  return (
    <section className="inspector-card image-source-card">
      <div className="inspector-card-header"><span className="card-title-text">组件图片</span></div>
      <div className="inspector-card-body">
        <div className="image-source-preview">
          {current ? (
            <img src={current.url} alt="" />
          ) : (
            <span className="image-source-empty"><ImageIcon size={22} />还没有图片</span>
          )}
        </div>
        <p className="inspector-hint">
          {current ? `当前：${current.path.split("/").at(-1)}` : "选一张图片，就会按原图大小显示在画布上。"}
        </p>
        <button type="button" className="mv-primary-btn" disabled={busy !== null} onClick={() => { void importFromPhone(); }}>
          {busy ? <Loader2 size={16} className="spin" /> : <Smartphone size={16} />}
          {busy ?? "从手机选一张"}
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
          <div className="mv-asset-library">
            {atlases.map((atlas) => {
              const expanded = expandedAtlases.has(atlas.id);
              return (
                <div className="mv-atlas-group" key={atlas.id}>
                  <button
                    type="button"
                    className="mv-atlas-head"
                    onClick={() => setExpandedAtlases((current) => {
                      const next = new Set(current);
                      if (next.has(atlas.id)) next.delete(atlas.id);
                      else next.add(atlas.id);
                      return next;
                    })}
                  >
                    {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <Layers3 size={14} />
                    <strong>{atlas.name}</strong>
                    <small>{atlas.assets.length} 张</small>
                  </button>
                  {expanded ? <div className="mv-asset-grid">{atlas.assets.map(renderTile)}</div> : null}
                </div>
              );
            })}
            {looseImages.length > 0 ? (
              <div className="mv-atlas-group">
                <div className="mv-atlas-head is-static">
                  <ImageIcon size={14} />
                  <strong>{atlases.length > 0 ? "其他素材" : "素材库"}</strong>
                  <small>{looseImages.length} 张</small>
                </div>
                <div className="mv-asset-grid">{looseImages.map(renderTile)}</div>
              </div>
            ) : null}
          </div>
        ) : null}
        {current ? (
          <>
            {removable ? (
              <button
                type="button"
                className="mv-ghost-btn"
                onClick={() => setRemovalOpen(true)}
              >
                <Eraser size={16} />抠背景变透明
              </button>
            ) : null}
            <button
              type="button"
              className="mv-ghost-btn"
              onClick={async () => {
                const ok = await dialogManager.confirm({
                  title: "清除组件图片",
                  message: "清除后组件会变成占位框，可随时重新选择。",
                  confirmText: "清除",
                  danger: true,
                });
                if (ok) onChange("");
              }}
            >
              清除图片
            </button>
          </>
        ) : null}
        <BackgroundRemovalDialog
          open={removalOpen}
          assetPath={value ?? null}
          projectDirectory={projectDirectory}
          onClose={() => setRemovalOpen(false)}
          onApplied={(path) => {
            onChange(path);
            toast("已换成透明底图片");
          }}
        />
      </div>
    </section>
  );
}
