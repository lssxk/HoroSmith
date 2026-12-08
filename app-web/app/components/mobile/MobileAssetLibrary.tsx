/**
 * 新增文件（HoroSmith 2026-12-05）：手机端素材页顶部。
 *
 * 旧的「文件」页是桌面文件树：进目录、选中文件夹、点小图标导入，手机上很难找。
 * 这里给最常用的三件事：大按钮「从手机导入」+ 素材九宫格 + 单击 / 长按两种手势。
 *
 * 修改（HoroSmith 2026-12-07，2.1.1，真机反馈）：
 *  - 单击素材不再直接放到画布（很容易误点多出一份），改为**打开这个素材的属性页**；
 *  - 长按（500ms）弹出确认后删除该素材；
 *  - 想放到画布时，在素材属性页点「放到画布中心」，或在属性面板里从素材库选择。
 */
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Loader2, Smartphone, Trash2 } from "lucide-react";
import { isImageAsset, type ProjectAsset } from "../../core/model";
import { useEditorStore } from "../../store/editorStore";
import { importFilesToProject, filesFromPicked } from "../../core/assetImport";
import { pickFilesFromDevice, toast } from "../../core/fs/hostBridge";
import { deleteResourceFile } from "../../core/projectIO";
import { dialogManager } from "../../core/dialog";

const LONG_PRESS_MS = 500;

export interface MobileAssetLibraryProps {
  projectDirectory: FileSystemDirectoryHandle | null;
  /** 单击素材：打开属性页（不再直接落到画布）。 */
  onOpenAsset: (path: string) => void;
}

export function MobileAssetLibrary({ projectDirectory, onOpenAsset }: MobileAssetLibraryProps) {
  const project = useEditorStore((state) => state.project);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const removeAsset = useEditorStore((state) => state.removeAsset);
  const [busy, setBusy] = useState<string | null>(null);
  // 长按删除：计时器 + 是否已经触发，触发后要吃掉随后的 click。
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const pressStart = useRef<{ x: number; y: number } | null>(null);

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
      // 修复（HoroSmith 2026-12-08，2.1.1）：JPG / WebP 等导入时会转成 PNG，如实说明；
      // 量不出尺寸时给出明确原因（旧版是静默的 0×0，用户只看到「当前尺寸未知」）。
      const notes: string[] = [];
      if (result.convertedPaths.length > 0) notes.push(`${result.convertedPaths.length} 张已转成 PNG`);
      if (result.downscaled.length > 0) {
        const first = result.downscaled[0]!;
        notes.push(`${result.downscaled.length} 张超大图已缩小到不超过 ${first.width}×${first.height} 量级`);
      }
      if (result.dimensionMissing.length > 0) {
        const names = result.dimensionMissing.map((path) => path.split("/").at(-1) ?? path).join("、");
        toast(`已导入 ${result.paths.length} 个素材，但「${names}」读不出像素尺寸（文件可能已损坏）`);
      } else {
        toast(`已导入 ${result.paths.length} 个素材${notes.length > 0 ? `（${notes.join("，")}）` : ""}`);
      }
      setBusy(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入失败");
      setBusy(null);
    }
  };

  const cancelPress = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressStart.current = null;
  };

  const deleteAsset = async (asset: ProjectAsset) => {
    const state = useEditorStore.getState();
    const used = state.project.resources.some(
      (resource) =>
        resource.attrs.src === asset.path ||
        resource.attrs.ref === `@${asset.path}` ||
        resource.children.some((child) => child.attrs.src === asset.path),
    );
    const ok = await dialogManager.confirm({
      title: "删除素材",
      message: used
        ? `「${asset.path}」正在被组件引用，删除后组件会缺图。确定删除？`
        : `确定删除素材「${asset.path}」？此操作无法恢复。`,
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
    toast(`已删除素材 ${asset.path.split("/").at(-1) ?? asset.path}`);
  };

  const beginPress = (asset: ProjectAsset, event: ReactPointerEvent<HTMLButtonElement>) => {
    longPressed.current = false;
    pressStart.current = { x: event.clientX, y: event.clientY };
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      longPressed.current = true;
      void deleteAsset(asset);
    }, LONG_PRESS_MS);
  };

  const movePress = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = pressStart.current;
    if (!start) return;
    if (Math.abs(event.clientX - start.x) > 12 || Math.abs(event.clientY - start.y) > 12) cancelPress();
  };

  return (
    <div className="mv-asset-block">
      <button type="button" className="mv-primary-btn" disabled={busy !== null} onClick={() => { void importFromPhone(); }}>
        {busy ? <Loader2 size={18} className="spin" /> : <Smartphone size={18} />}
        {busy ?? "从手机导入图片"}
      </button>
      {/* 修复（2.1.1）：JPG / WebP / GIF / BMP 导入时自动转成 PNG（表盘只认得 PNG），先说明再导入。 */}
      <p className="mv-sheet-hint">支持 PNG / JPG / WebP / GIF / BMP，可多选；非 PNG 会自动转成 PNG。点一下打开属性；长按删除。</p>
      {images.length > 0 ? (
        <div className="mv-asset-grid">
          {images.map((asset) => (
            <button
              key={asset.path}
              type="button"
              className="mv-asset-tile"
              onPointerDown={(event) => beginPress(asset, event)}
              onPointerMove={movePress}
              onPointerUp={cancelPress}
              onPointerCancel={cancelPress}
              onClick={() => {
                // 长按已经执行过删除：这次伴随的 click 直接吃掉。
                if (longPressed.current) {
                  longPressed.current = false;
                  return;
                }
                onOpenAsset(asset.path);
              }}
              onContextMenu={(event) => event.preventDefault()}
              title={`${asset.path}（点一下打开属性，长按删除）`}
            >
              <img src={asset.url} alt="" loading="lazy" />
              <span>{asset.path.split("/").at(-1)}</span>
              {/* 触屏没有 hover，给一个常驻的删除提示图标（长按命中同一块区域）。 */}
              <em className="mv-asset-tile-hint" aria-hidden="true"><Trash2 size={11} /></em>
            </button>
          ))}
        </div>
      ) : (
        <p className="mv-sheet-empty">还没有素材。导入一张图片就能开始拼表盘。</p>
      )}
    </div>
  );
}
