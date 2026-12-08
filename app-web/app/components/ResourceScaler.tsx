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
import { applyResourceScale, layoutAnchorAdjustments, planResourceScale, restoreTargetOf, sharedAssets } from "../core/resourceScale";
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
  // 新增（2.1.1）：缩小会真的压缩素材像素，这里给出「还原原始尺寸」入口；
  // 缩放时已保留原始字节，所以能回到原始清晰度，不再是一张放大的糊图。
  const restore = useMemo(() => restoreTargetOf(project, resource), [project, resource]);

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
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2) {
      // 修复（2.1.1）：以前宽高可以被输成 0/负数，落盘会生成 0×0 的坏 PNG。
      setWidthInput(size.width > 0 ? String(size.width) : "");
      setHeightInput(size.height > 0 ? String(size.height) : "");
      toast("宽高至少 2 px；过小会导致素材看不清");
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
          {size.width > 0 && size.height > 0
            ? <>当前 <strong>{size.width}×{size.height} px</strong></>
            : <>当前尺寸未知</>}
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
        {/* 修改（HoroSmith 2026-12-07，2.1.1 修订，真机反馈）：
            以前点一下「－/＋」就按 10% 立即重采样素材，手一抖就改了原图分辨率、还得再点回来。
            现在：每次点只调整 5%，滑杆/预设也只改数字，**点「确定缩放」才真正压缩素材**。 */}
        <div className="scale-slider-row">
          <button
            type="button"
            className="mv-icon-btn"
            disabled={busy}
            onClick={() => setPercent((current) => Math.max(25, current - 5))}
            aria-label="缩小 5%"
            title="每次缩小 5%，点「确定缩放」后才生效"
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
          />
          <button
            type="button"
            className="mv-icon-btn"
            disabled={busy}
            onClick={() => setPercent((current) => Math.min(200, current + 5))}
            aria-label="放大 5%"
            title="每次放大 5%，点「确定缩放」后才生效"
          >
            <Plus size={16} />
          </button>
          <span className="scale-percent">{percent}%</span>
        </div>
        {restore ? (
          <button
            type="button"
            className="mv-ghost-btn"
            disabled={busy}
            onClick={() => { void run(1, restore); }}
            title={`把素材还原到原始像素 ${restore.width}×${restore.height}`}
          >
            还原原始尺寸（{restore.width}×{restore.height}）
          </button>
        ) : null}
        <div className="scale-preset-row">
          {PRESETS.map((value) => (
            <button key={value} type="button" disabled={busy} onClick={() => setPercent(value)}>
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
          {busy ? "正在压缩素材…" : percent === 100 ? "确定缩放（当前 100%）" : `确定缩放（${percent}%）`}
        </button>
        <p className="inspector-hint">
          先点「－/＋」或拖滑杆选比例（每格 5%），确认无误后再点「确定缩放」才会真正压缩素材；缩放会保留原图，随时能还原。
        </p>
      </div>
    </section>
  );
}
