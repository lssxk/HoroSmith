/**
 * 新增文件（HoroSmith 2026-12-07，2.1.1 修订）：给「组合组件（Widget）」加图片的入口。
 *
 * 用户反馈（真机）：把「组合组件」放到画布之后，属性面板里只有「子项 +1 / +10」，
 * 点出来的是一个 `ref` 为空的子项 —— 根本不知道图片要从哪里来。组合（Widget）在格式上
 * 只是「引用 + 相对坐标」的容器，图片必须先是一个独立的 `Image` 资源再被引用。
 * 这个对话框把这一步做完：选图（手机 / 素材库）→ 自动建 Image 资源 → 自动加一条子项引用，
 * 一次点击完成，不需要用户先懂资源模型。
 */
import { useMemo, useState } from "react";
import { ImagePlus, Loader2, Smartphone, X } from "lucide-react";
import { getResourceName, isImageAsset, type ProjectAsset, type WatchfaceResource } from "../../core/model";
import { useEditorStore } from "../../store/editorStore";
import { filesFromPicked, importFilesToProject } from "../../core/assetImport";
import { pickFilesFromDevice, toast } from "../../core/fs/hostBridge";

export interface WidgetImageDialogProps {
  open: boolean;
  widget: WatchfaceResource | null;
  projectDirectory: FileSystemDirectoryHandle | null;
  onClose: () => void;
}

export function WidgetImageDialog({ open, widget, projectDirectory, onClose }: WidgetImageDialogProps) {
  const project = useEditorStore((state) => state.project);
  const addResource = useEditorStore((state) => state.addResource);
  const addChild = useEditorStore((state) => state.addChild);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const [busy, setBusy] = useState<string | null>(null);

  const images = useMemo<ProjectAsset[]>(
    () => Object.values(project.assets).filter(isImageAsset).sort((left, right) => left.path.localeCompare(right.path)),
    [project.assets],
  );

  if (!open || !widget) return null;

  /**
   * 建 Image 资源 + 加一条 Widget 子项。
   * 子项坐标默认 0,0（Widget 内部坐标），用户可以再到属性面板里改；新图会立刻出现在组合里。
   */
  const attachImage = (path: string) => {
    try {
      const resourceId = addResource("Image", { src: path });
      const created = useEditorStore.getState().project.resources.find((entry) => entry.id === resourceId);
      const name = created ? getResourceName(created) : "";
      if (!name) throw new Error("图片资源创建失败");
      addChild(widget.id, { ref: `@${name}`, x: "0", y: "0" });
      toast(`已把图片加入组合（子项引用 @${name}），可在属性里改它在组合内的坐标`);
      onClose();
    } catch (error) {
      toast(error instanceof Error ? error.message : "添加图片失败");
    }
  };

  const pickFromPhone = async () => {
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
        return;
      }
      replaceAssetLibrary(result.assets, result.folders);
      attachImage(result.paths[0]);
    } catch (error) {
      toast(error instanceof Error ? `导入失败：${error.message}` : "导入失败");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        className="modal widget-image-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="给组合组件添加图片"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <h2><ImagePlus size={16} className="card-icon" /> 给组合添加图片</h2>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </header>
        <div className="widget-image-dialog-body">
          <p className="inspector-hint">
            组合（Widget）本身不存像素，它只引用其它资源。选一张图后，会新建一个「图片」资源并自动加进这个组合；
            之后可以在「子组件列表」里改它的坐标。
          </p>
          <button type="button" className="mv-primary-btn" disabled={busy !== null} onClick={() => { void pickFromPhone(); }}>
            {busy ? <Loader2 size={16} className="spin" /> : <Smartphone size={16} />}
            {busy ?? "从手机选择图片"}
          </button>
          {images.length > 0 ? (
            <>
              <p className="mv-sheet-hint">或者用已经导入过的图片：</p>
              <div className="widget-image-grid">
                {images.map((asset) => (
                  <button key={asset.path} type="button" className="widget-image-tile" onClick={() => attachImage(asset.path)}>
                    <img src={asset.url} alt="" loading="lazy" />
                    <span>{asset.path.split("/").at(-1)}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="mv-sheet-empty">还没有导入过图片，用上面的按钮选一张。</p>
          )}
        </div>
      </section>
    </div>
  );
}
