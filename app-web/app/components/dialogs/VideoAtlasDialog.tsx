/**
 * 新增文件（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：「视频 → 帧动画图集」对话框。
 *
 * 用户要的能力：选一段 ≤3 秒的视频，按约 24fps 切成图集，当动态壁纸用；
 * 注意不要把不可见位置的画面也打进 bin（否则包体爆炸）。
 *
 * 实现：`core/videoAtlas.ts` 负责规划（裁切到画布比例、按体积预算降分辨率、帧率可选），
 * 这个对话框负责选视频、确认参数、抽帧、写素材、最后生成 ImageArray + Sprite 并放到画布中心。
 */
import { useState } from "react";
import { Clapperboard, Film, Loader2, Smartphone, X } from "lucide-react";
import { useEditorStore } from "../../store/editorStore";
import { pickFilesFromDevice, toast } from "../../core/fs/hostBridge";
import { createProjectAssetFromBytes, writeResourceAssets } from "../../core/projectIO";
import { getResourceName, normalizePath, type ProjectAsset } from "../../core/model";
import {
  DEFAULT_ATLAS_RAW_BUDGET,
  FRAME_RATE_OPTIONS,
  MAX_VIDEO_SECONDS,
  extractVideoFrames,
  planVideoAtlas,
  probeVideoDuration,
  probeVideoSize,
  type VideoPlan,
} from "../../core/videoAtlas";

export interface VideoAtlasDialogProps {
  open: boolean;
  projectDirectory: FileSystemDirectoryHandle | null;
  onClose: () => void;
}

const BUDGET_OPTIONS = [
  { key: "small", label: "小（≈0.6 MB 解压）", value: 600_000 },
  { key: "medium", label: "中（≈1.2 MB 解压，推荐）", value: DEFAULT_ATLAS_RAW_BUDGET },
  { key: "large", label: "大（≈2 MB 解压，可能卡）", value: 2_000_000 },
] as const;

function sanitizeName(value: string): string {
  const stem = value.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, "_").trim() || "video";
  return stem.slice(0, 24);
}

export function VideoAtlasDialog({ open, projectDirectory, onClose }: VideoAtlasDialogProps) {
  const project = useEditorStore((state) => state.project);
  const addAsset = useEditorStore((state) => state.addAsset);
  const addAssetFolder = useEditorStore((state) => state.addAssetFolder);
  const addResourceWithChildren = useEditorStore((state) => state.addResourceWithChildren);
  const addResourceToCanvas = useEditorStore((state) => state.addResourceToCanvas);

  const [video, setVideo] = useState<{ blob: Blob; name: string; duration: number; width: number; height: number } | null>(null);
  const [fps, setFps] = useState(24);
  const [budget, setBudget] = useState<number>(DEFAULT_ATLAS_RAW_BUDGET);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  if (!open) return null;

  const plan = video
    ? planVideoAtlas({
      durationSeconds: video.duration,
      fps,
      canvasWidth: project.canvas.width,
      canvasHeight: project.canvas.height,
      maxRawBytes: budget,
    })
    : null;

  const reset = () => {
    setVideo(null);
    setError(null);
    setBusy(null);
    setProgress(null);
  };

  const pickVideo = async () => {
    setError(null);
    setBusy("正在打开手机文件选择器…");
    try {
      const picked = await pickFilesFromDevice({ mime: "video/*" });
      if (!picked || picked.length === 0) return;
      const entry = picked[0]!;
      setBusy("正在读取视频信息…");
      const blob = new Blob([entry.bytes as unknown as BlobPart], { type: entry.mime || "video/mp4" });
      const duration = await probeVideoDuration(blob);
      const size = await probeVideoSize(blob);
      if (!duration) {
        setError("读不到视频时长：这个文件可能不是手机能解码的视频格式（试试 MP4 / H.264）");
        return;
      }
      if (duration > MAX_VIDEO_SECONDS + 0.35) {
        setError(`视频 ${duration.toFixed(2)} 秒，超过 ${MAX_VIDEO_SECONDS} 秒上限。请先裁剪到 3 秒以内再导入。`);
        return;
      }
      setVideo({
        blob,
        name: entry.name,
        duration,
        width: size?.width ?? project.canvas.width,
        height: size?.height ?? project.canvas.height,
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : "选择视频失败");
    } finally {
      setBusy(null);
    }
  };

  const generate = async () => {
    if (!video || !plan || !plan.ok) return;
    const confirmed = plan.plan;
    setError(null);
    setBusy("正在按帧抽图…");
    setProgress({ done: 0, total: confirmed.frameCount });
    try {
      const frames = await extractVideoFrames(
        video.blob,
        confirmed,
        project.canvas.width,
        project.canvas.height,
        (done, total) => setProgress({ done, total }),
      );
      setBusy("正在保存帧素材…");
      const stem = sanitizeName(video.name);
      const folderPath = `generated/video/${stem}`;
      const assets: ProjectAsset[] = [];
      for (let index = 0; index < frames.length; index += 1) {
        const bytes = new Uint8Array(await frames[index]!.arrayBuffer());
        const path = `${folderPath}/frame_${String(index).padStart(2, "0")}.png`;
        assets.push(await createProjectAssetFromBytes(path, bytes));
      }
      for (const asset of assets) addAsset(asset);
      addAssetFolder("generated");
      addAssetFolder("generated/video");
      addAssetFolder(folderPath);
      if (projectDirectory) {
        try {
          await writeResourceAssets(projectDirectory, assets);
        } catch (writeError) {
          console.warn("帧素材写入工程目录失败：", writeError);
        }
      }
      setBusy("正在生成图集与帧动画…");
      const arrayId = addResourceWithChildren(
        "ImageArray",
        { name: `${stem}_frames`, format: "indexed8", compressMethod: "RLEReversed" },
        assets.map((asset) => ({ src: normalizePath(asset.path) })),
      );
      const array = useEditorStore.getState().project.resources.find((entry) => entry.id === arrayId);
      const arrayName = array ? getResourceName(array) : "";
      if (!arrayName) throw new Error("图集创建失败");
      const spriteId = addResourceToCanvas("Sprite", {
        ref: `@${arrayName}`,
        interval: String(Math.max(1, Math.round(1000 / confirmed.fps))),
        // 格式默认 0（C 级字段，样本里没有 Sprite，语义按参考实现透传）
        repeatCount: "0",
        name: `${stem}_sprite`,
      });
      const sprite = useEditorStore.getState().project.resources.find((entry) => entry.id === spriteId);
      toast(
        `已生成 ${confirmed.frameCount} 帧（${confirmed.fps}fps，每帧 ${confirmed.output.width}×${confirmed.output.height}），`
        + `图集「${arrayName}」+ 帧动画「${sprite ? getResourceName(sprite) : ""}」已放到画布中心`,
      );
      reset();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : "生成帧动画失败");
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        className="modal video-atlas-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="视频生成帧动画"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <h2><Clapperboard size={16} className="card-icon" /> 视频 → 帧动画（动态壁纸）</h2>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </header>
        <div className="video-atlas-body">
          <p className="inspector-hint">
            选一段 <strong>3 秒以内</strong> 的视频，按约 24fps 抽帧，生成「图集 + 帧动画」并放到画布中心。
            只会取画面里真正会显示的区域（按画布比例居中裁切），视频里看不见的部分不会打进 bin。
          </p>

          {error ? <div className="video-atlas-error">{error}</div> : null}

          {!video ? (
            <button type="button" className="mv-primary-btn" disabled={busy !== null} onClick={() => { void pickVideo(); }}>
              {busy ? <Loader2 size={16} className="spin" /> : <Smartphone size={16} />}
              {busy ?? "从手机选择视频（≤3 秒）"}
            </button>
          ) : (
            <>
              <div className="video-atlas-summary">
                <Film size={16} />
                <div>
                  <strong>{video.name}</strong>
                  <small>{video.duration.toFixed(2)} 秒 · {video.width}×{video.height}</small>
                </div>
                <button type="button" className="mv-ghost-btn" onClick={reset} disabled={busy !== null}>换一个</button>
              </div>

              <div className="ts-field">
                <span className="ts-label">帧率</span>
                <div className="ts-chips">
                  {FRAME_RATE_OPTIONS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`ts-chip${fps === value ? " is-active" : ""}`}
                      disabled={busy !== null}
                      onClick={() => setFps(value)}
                    >
                      {value}fps
                    </button>
                  ))}
                </div>
              </div>

              <div className="ts-field">
                <span className="ts-label">体积预算</span>
                <div className="ts-chips">
                  {BUDGET_OPTIONS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      className={`ts-chip${budget === option.value ? " is-active" : ""}`}
                      disabled={busy !== null}
                      onClick={() => setBudget(option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              {plan && !plan.ok ? <div className="video-atlas-error">{plan.error}</div> : null}
              {plan && plan.ok ? (
                <div className="video-atlas-plan">
                  <span>共 {plan.plan.frameCount} 帧</span>
                  <span>每帧 {plan.plan.output.width}×{plan.plan.output.height}</span>
                  <span>预计图集 ≈ {Math.round(plan.plan.estimatedBinBytes / 1024)} KB</span>
                  {plan.plan.notes.map((note) => <small key={note}>{note}</small>)}
                </div>
              ) : null}

              {progress ? (
                <div className="video-atlas-progress">
                  <Loader2 size={14} className="spin" />
                  <span>正在抽帧 {progress.done}/{progress.total}</span>
                  <div className="video-atlas-progress-bar">
                    <span style={{ width: `${progress.total ? Math.round(progress.done / progress.total * 100) : 0}%` }} />
                  </div>
                </div>
              ) : null}

              <button
                type="button"
                className="mv-primary-btn"
                disabled={busy !== null || !plan || !plan.ok}
                onClick={() => { void generate(); }}
              >
                {busy ? <Loader2 size={16} className="spin" /> : <Clapperboard size={16} />}
                {busy ?? "生成帧动画并放到画布"}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

export type { VideoPlan };
