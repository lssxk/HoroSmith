/**
 * 新增文件（HoroSmith 2026-12-05）：手机端素材页顶部。
 *
 * 旧的「文件」页是桌面文件树：进目录、选中文件夹、点小图标导入，手机上很难找。
 * 这里给最常用的两件事：大按钮「从手机导入」+ 素材九宫格，点一下就直接放到画布。
 */
import { useMemo, useState } from "react";
import { Loader2, Smartphone } from "lucide-react";
import { isImageAsset, type ProjectAsset } from "../../core/model";
import { useEditorStore } from "../../store/editorStore";
import { importFilesToProject, filesFromPicked } from "../../core/assetImport";
import { pickFilesFromDevice, toast } from "../../core/fs/hostBridge";

export interface MobileAssetLibraryProps {
  projectDirectory: FileSystemDirectoryHandle | null;
  onUseAsset: (path: string) => void;
}

export function MobileAssetLibrary({ projectDirectory, onUseAsset }: MobileAssetLibraryProps) {
  const project = useEditorStore((state) => state.project);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const [busy, setBusy] = useState<string | null>(null);

  const images = useMemo<ProjectAsset[]>(
    () => Object.values(project.assets).filter(isImageAsset).sort((left, right) => left.path.localeCompare(right.path)),
    [project.assets],
  );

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
      toast(`已导入 ${result.paths.length} 个素材`);
      setBusy(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入失败");
      setBusy(null);
    }
  };

  return (
    <div className="mv-asset-block">
      <button type="button" className="mv-primary-btn" disabled={busy !== null} onClick={() => { void importFromPhone(); }}>
        {busy ? <Loader2 size={18} className="spin" /> : <Smartphone size={18} />}
        {busy ?? "从手机导入图片"}
      </button>
      <p className="mv-sheet-hint">支持 PNG / JPG / WebP，可多选；导入后点图片即可放到画布。</p>
      {images.length > 0 ? (
        <div className="mv-asset-grid">
          {images.map((asset) => (
            <button key={asset.path} type="button" className="mv-asset-tile" onClick={() => onUseAsset(asset.path)}>
              <img src={asset.url} alt="" loading="lazy" />
              <span>{asset.path.split("/").at(-1)}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="mv-sheet-empty">还没有素材。导入一张图片就能开始拼表盘。</p>
      )}
    </div>
  );
}
