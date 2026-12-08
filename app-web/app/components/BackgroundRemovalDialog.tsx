/**
 * 新增文件（HoroSmith 2026-12-05，dev.5）：把图片背景扣成透明的对话框。
 *
 * 场景：用户从手机选了一张白底/纯色底的图标，直接放到表盘上会带一块方块。
 * 这里提供手机可操作的流程：
 *   选图 → 自动猜背景色 → 拖动容差 → 点画布取色 → 应用（生成透明 PNG 并绑定）。
 *
 * 算法在 core/backgroundRemoval.ts，纯像素操作；本文件只负责画布和交互。
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Eraser, Loader2, RotateCcw, X } from "lucide-react";
import {
  estimateBackgroundColor,
  removeBackground,
  rgbToHex,
  samplePixelColor,
  type BackgroundRemovalMode,
  type Rgb,
} from "../core/backgroundRemoval";
import { createProjectAssetFromBytes, writeResourceAssets } from "../core/projectIO";
import { uniqueAssetPath } from "../core/componentScaffold";
import { useEditorStore } from "../store/editorStore";
import { toast } from "../core/fs/hostBridge";

const MAX_PROCESS_SIDE = 1200;

export interface BackgroundRemovalDialogProps {
  open: boolean;
  assetPath: string | null;
  projectDirectory: FileSystemDirectoryHandle | null;
  onClose: () => void;
  onApplied?: (path: string) => void;
}

interface SourcePixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export function BackgroundRemovalDialog({
  open,
  assetPath,
  projectDirectory,
  onClose,
  onApplied,
}: BackgroundRemovalDialogProps) {
  const project = useEditorStore((state) => state.project);
  const addAsset = useEditorStore((state) => state.addAsset);
  const asset = assetPath ? project.assets[assetPath] : undefined;

  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [source, setSource] = useState<SourcePixels | null>(null);
  const [tolerance, setTolerance] = useState(28);
  const [mode, setMode] = useState<BackgroundRemovalMode>("edge");
  const [backgroundColor, setBackgroundColor] = useState<Rgb | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [stats, setStats] = useState<{ removedRatio: number; backgroundColor: Rgb } | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);

  // 打开时把素材画到离屏 canvas，取出像素。
  useEffect(() => {
    if (!open || !asset) {
      setSource(null);
      setStats(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setTolerance(28);
    setMode("edge");
    setShowOriginal(false);
    setStats(null);
    const load = async () => {
      try {
        const bitmap = await createImageBitmap(asset.blob);
        const scale = Math.min(1, MAX_PROCESS_SIDE / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = sourceCanvasRef.current ?? document.createElement("canvas");
        sourceCanvasRef.current = canvas;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("当前环境不支持 Canvas 2D");
        context.clearRect(0, 0, width, height);
        context.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        const imageData = context.getImageData(0, 0, width, height);
        if (cancelled) return;
        setSource({ data: imageData.data, width, height });
        setBackgroundColor(estimateBackgroundColor({ data: imageData.data, width, height }));
      } catch (error) {
        if (!cancelled) toast(error instanceof Error ? error.message : "读取图片失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, asset]);

  // 参数变化后重新计算并画到预览 canvas。
  useEffect(() => {
    if (!open || !source || loading) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const result = removeBackground(source, { tolerance, mode, backgroundColor: backgroundColor ?? undefined });
      const context = canvas.getContext("2d");
      if (!context) return;
      canvas.width = result.width;
      canvas.height = result.height;
      const output = context.createImageData(result.width, result.height);
      if (showOriginal) {
        output.data.set(source.data);
      } else {
        output.data.set(result.data);
      }
      context.putImageData(output, 0, 0);
      setStats({ removedRatio: result.removedRatio, backgroundColor: result.backgroundColor });
    }, 40);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, source, loading, tolerance, mode, backgroundColor, showOriginal]);

  const backgroundHex = useMemo(
    () => (backgroundColor ? rgbToHex(backgroundColor) : "#ffffff"),
    [backgroundColor],
  );

  if (!open) return null;

  const pickColor = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !source) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * canvas.width);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * canvas.height);
    const color = samplePixelColor(source, x, y);
    if (color) {
      setBackgroundColor(color);
      toast(`已取背景色 ${rgbToHex(color)}`);
    }
  };

  const apply = async () => {
    if (!source || !assetPath || !asset) return;
    setApplying(true);
    try {
      const result = removeBackground(source, { tolerance, mode, backgroundColor: backgroundColor ?? undefined });
      const canvas = document.createElement("canvas");
      canvas.width = result.width;
      canvas.height = result.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("当前环境不支持 Canvas 2D");
      const imageData = context.createImageData(result.width, result.height);
      imageData.data.set(result.data);
      context.putImageData(imageData, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("生成透明 PNG 失败");
      const bytes = new Uint8Array(await blob.arrayBuffer());

      const slash = assetPath.lastIndexOf("/");
      const directory = slash >= 0 ? assetPath.slice(0, slash + 1) : "";
      const fileName = assetPath.slice(slash + 1);
      const dot = fileName.lastIndexOf(".");
      const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
      const desired = `${directory}${stem}_transparent.png`;
      const path = uniqueAssetPath(useEditorStore.getState().project, desired);
      const newAsset = await createProjectAssetFromBytes(path, bytes);
      addAsset(newAsset);
      if (projectDirectory) {
        try {
          await writeResourceAssets(projectDirectory, [newAsset]);
        } catch (error) {
          toast(`透明图已加入工程，但写入手机目录失败：${error instanceof Error ? error.message : "未知错误"}`);
        }
      }
      toast(`已生成透明图：${path.split("/").at(-1)}`);
      onApplied?.(path);
      onClose();
    } catch (error) {
      toast(error instanceof Error ? error.message : "抠背景失败");
    } finally {
      setApplying(false);
    }
  };

  /**
   * 修复（HoroSmith 2026-12-07，2.1.1，真机反馈）：
   * 抠图对话框原先渲染在属性抽屉内部，而属性抽屉是 `position:fixed; z-index:92` 的层叠上下文，
   * 对话框再高的 z-index 也出不了这一层，于是抽屉顶部的「横杠把手」（z-index:93）会盖在对话框上，
   * 看起来像上一页的指示器卡在画面里。portal 到 body 后对话框独立成层，把手不会再穿出来。
   * 遮罩也从 onPointerDown 改为 onClick —— 按下即卸载面板，随后的 click 会打到后面的控件。
   */
  return createPortal(
    <div className="modal-backdrop bg-removal-backdrop" role="presentation" onClick={onClose}>
      <section
        className="modal bg-removal-panel"
        role="dialog"
        aria-modal="true"
        aria-label="抠除背景"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <div className="bg-removal-title">
            <Eraser size={18} />
            <div>
              <strong>抠除背景</strong>
              <small>{assetPath?.split("/").at(-1) ?? "图片"}</small>
            </div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </header>

        <div className="bg-removal-body">
          <div className="bg-removal-canvas-wrap">
            {loading ? (
              <div className="bg-removal-loading"><Loader2 size={20} className="spin" />正在读取图片…</div>
            ) : (
              <canvas
                ref={previewCanvasRef}
                className="bg-removal-canvas"
                onPointerDown={pickColor}
                title="点一下画面上的颜色，就能把那种颜色当作背景"
              />
            )}
            {stats ? (
              <span className="bg-removal-stat">
                已去除 {(stats.removedRatio * 100).toFixed(0)}%
              </span>
            ) : null}
          </div>

          <div className="bg-removal-controls">
            <div className="bg-removal-row">
              <span className="bg-removal-label">背景色</span>
              <span className="bg-removal-swatch" style={{ background: backgroundHex }} />
              <code>{backgroundHex}</code>
              <span className="bg-removal-tip">点画布取色</span>
            </div>

            <label className="bg-removal-row bg-removal-slider">
              <span className="bg-removal-label">容差</span>
              <input
                type="range"
                min={0}
                max={100}
                value={tolerance}
                onChange={(event) => setTolerance(Number(event.target.value))}
                aria-label="抠图容差"
              />
              <strong>{tolerance}</strong>
            </label>

            <div className="bg-removal-row">
              <span className="bg-removal-label">范围</span>
              <div className="ts-segment bg-removal-segment">
                <button
                  type="button"
                  className={`ts-segment-btn${mode === "edge" ? " is-active" : ""}`}
                  onClick={() => setMode("edge")}
                >
                  只删边缘相连
                </button>
                <button
                  type="button"
                  className={`ts-segment-btn${mode === "global" ? " is-active" : ""}`}
                  onClick={() => setMode("global")}
                >
                  全局同色
                </button>
              </div>
            </div>

            <div className="bg-removal-row">
              <span className="bg-removal-label">对比</span>
              <button
                type="button"
                className="mv-ghost-btn bg-removal-compare"
                onPointerDown={() => setShowOriginal(true)}
                onPointerUp={() => setShowOriginal(false)}
                onPointerLeave={() => setShowOriginal(false)}
              >
                <RotateCcw size={14} />按住看原图
              </button>
              <button
                type="button"
                className="mv-ghost-btn bg-removal-compare"
                onClick={() => {
                  setTolerance(28);
                  setMode("edge");
                  setBackgroundColor(source ? estimateBackgroundColor(source) : null);
                }}
              >
                重置参数
              </button>
            </div>
          </div>

          <p className="inspector-hint">
            先用默认参数试一下；如果边缘还留着一圈底色，把容差调大一点；
            如果主体被删掉了，把容差调小或切到「只删边缘相连」。
          </p>
        </div>

        <footer className="bg-removal-footer">
          <button type="button" className="mv-ghost-btn" onClick={onClose} disabled={applying}>取消</button>
          <button type="button" className="mv-primary-btn" onClick={() => { void apply(); }} disabled={applying || !source || loading}>
            {applying ? <Loader2 size={16} className="spin" /> : <Check size={16} />}
            {applying ? "正在生成…" : "应用并生成透明图"}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
