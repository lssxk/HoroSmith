/**
 * 新增文件（HoroSmith 2026-12-05）：组件缩放控件。
 *
 * 为什么不是简单改 x/y/w/h：格式里图片尺寸就是素材像素尺寸，`<Layout>` 只有 x/y。
 * 所以「缩放」= 重新采样素材像素（缩小自动压缩分辨率），文字 = 改字号。
 * 面板给出百分比滑杆 + 直接输入宽高，手机上都用大触控目标。
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2, Minus, Plus } from "lucide-react";
import { measureForPlacement } from "../core/layoutPlacement";
import { applyResourceScale, layoutAnchorAdjustments, planResourceScale, sharedAssets } from "../core/resourceScale";
import type { WatchfaceResource } from "../core/model";
import { useEditorStore } from "../store/editorStore";
import { dialogManager } from "../core/dialog";
import { toast } from "../core/fs/hostBridge";

const PRESETS = [50, 75, 100, 125, 150];

export function ResourceScaler({ resource }: { resource: WatchfaceResource }) {
  const project = useEditorStore((state) => state.project);
  const applyScaledResource = useEditorStore((state) => state.applyScaledResource);
  const updateLayout = useEditorStore((state) => state.updateLayout);
  const [percent, setPercent] = useState(100);
  const [widthInput, setWidthInput] = useState("");
  const [heightInput, setHeightInput] = useState("");
  const [busy, setBusy] = useState(false);

  const size = useMemo(() => measureForPlacement(project, resource), [project, resource]);
  const plan = useMemo(() => planResourceScale(project, resource, 1), [project, resource]);

  useEffect(() => {
    setWidthInput(size.width > 0 ? String(size.width) : "");
    setHeightInput(size.height > 0 ? String(size.height) : "");
  }, [size.width, size.height, resource.id]);

  const adjustLayouts = (nextWidth: number, nextHeight: number) => {
    for (const update of layoutAnchorAdjustments(project, resource, nextWidth, nextHeight)) {
      updateLayout(update.themeId, update.layoutId, { x: String(update.x), y: String(update.y) });
    }
  };

  const run = async (factor: number, target?: { width: number; height: number }) => {
    if (busy) return;
    const nextPlan = planResourceScale(project, resource, factor, { target });
    if (nextPlan.kind === "unsupported") {
      toast(nextPlan.unsupportedReason ?? "该组件暂不支持缩放");
      return;
    }
    const shared = sharedAssets(nextPlan);
    if (shared.length > 0) {
      const names = shared.map((asset) => asset.path.split("/").at(-1)).join("、");
      const ok = await dialogManager.confirm({
        title: "素材被多处使用",
        message: `${names} 还被其他组件引用，缩放会同时影响它们。继续？`,
        confirmText: "一起缩放",
        cancelText: "取消",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const applied = await applyResourceScale(
        project,
        resource,
        factor,
        (attrs, assets) => applyScaledResource(resource.id, attrs, assets),
        { target },
      );
      adjustLayouts(applied.target.width, applied.target.height);
      setPercent(100);
      toast(`已缩放到 ${applied.target.width}×${applied.target.height}${applied.kind === "image" ? "，素材已按新分辨率压缩" : ""}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "缩放失败");
    } finally {
      setBusy(false);
    }
  };

  const commitInputs = () => {
    const width = Math.round(Number(widthInput));
    const height = Math.round(Number(heightInput));
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      setWidthInput(String(size.width));
      setHeightInput(String(size.height));
      return;
    }
    if (width === size.width && height === size.height) return;
    void run(1, { width, height });
  };

  if (plan.kind === "unsupported") {
    return (
      <section className="inspector-card">
        <div className="inspector-card-header"><span className="card-title-text">尺寸与缩放</span></div>
        <div className="inspector-card-body">
          <p className="inspector-hint">{plan.unsupportedReason}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="inspector-card">
      <div className="inspector-card-header"><span className="card-title-text">尺寸与缩放</span></div>
      <div className="inspector-card-body">
        <p className="inspector-hint">
          当前 <strong>{size.width}×{size.height} px</strong>
          {plan.kind === "image" ? "（图片按新尺寸重新压缩，导出体积会同步变小）" : "（文字按字号缩放）"}
        </p>
        <div className="size-input-row">
          <label>
            <span>宽</span>
            <input
              type="number"
              inputMode="numeric"
              value={widthInput}
              disabled={busy}
              onChange={(event) => setWidthInput(event.target.value)}
              onBlur={commitInputs}
              onKeyDown={(event) => { if (event.key === "Enter") commitInputs(); }}
            />
          </label>
          <label>
            <span>高</span>
            <input
              type="number"
              inputMode="numeric"
              value={heightInput}
              disabled={busy}
              onChange={(event) => setHeightInput(event.target.value)}
              onBlur={commitInputs}
              onKeyDown={(event) => { if (event.key === "Enter") commitInputs(); }}
            />
          </label>
        </div>
        <div className="scale-slider-row">
          {/* 修复（2026-12-10）：以前点「－/＋」只改百分比数字、不真正缩放，新手会以为没反应。
              现在点一下立即按新比例缩放（滑杆仍然松手才应用，避免拖动时反复重采样）。 */}
          <button
            type="button"
            className="mv-icon-btn"
            disabled={busy}
            onClick={() => { const next = Math.max(25, percent - 10); setPercent(next); void run(next / 100); }}
            aria-label="缩小"
          >
            <Minus size={16} />
          </button>
          <input
            type="range"
            min={25}
            max={200}
            step={5}
            value={percent}
            disabled={busy}
            onChange={(event) => setPercent(Number(event.target.value))}
            onPointerUp={() => { void run(percent / 100); }}
            onKeyUp={() => { void run(percent / 100); }}
          />
          <button
            type="button"
            className="mv-icon-btn"
            disabled={busy}
            onClick={() => { const next = Math.min(200, percent + 10); setPercent(next); void run(next / 100); }}
            aria-label="放大"
          >
            <Plus size={16} />
          </button>
          <span className="scale-percent">{percent}%</span>
        </div>
        <div className="scale-preset-row">
          {PRESETS.map((value) => (
            <button key={value} type="button" disabled={busy} onClick={() => { setPercent(value); void run(value / 100); }}>
              {value}%
            </button>
          ))}
        </div>
        <button
          type="button"
          className="mv-primary-btn"
          disabled={busy || percent === 100}
          onClick={() => { void run(percent / 100); }}
        >
          {busy ? <Loader2 size={16} className="spin" /> : null}
          {busy ? "正在压缩素材…" : `应用 ${percent}% 缩放`}
        </button>
      </div>
    </section>
  );
}
