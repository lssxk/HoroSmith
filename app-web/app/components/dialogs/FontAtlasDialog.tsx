/**
 * 用 TTF/OTF 生成数字图集（新增：HoroSmith 2026-12-09，dev.11）
 *
 * 用户需求：「加入 ttf 字体转数字图集的功能，还可以自定义颜色」。
 *
 * 流程：选字体文件 → 现场栅格化 0-9（可带负号/小数点）→ 预览 → 生成。
 * 生成的是**同尺寸、同基线**的透明 PNG 帧（规格见 docs/format/font-atlas-spec.md §1.2），
 * 写进 `resources/` 后装进 ImageArray；组件本来就有图集时只替换帧序，不动 ref。
 *
 * 字体文件本身不写进工程：表盘上放的是位图，带上 TTF 只会把包撑大，
 * 也会带来授权问题（字形版权跟着字体走）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Loader2, Smartphone, Type, X } from "lucide-react";
import { useEditorStore } from "../../store/editorStore";
import { pickFilesFromDevice, toast } from "../../core/fs/hostBridge";
import { createProjectAssetFromBytes, writeResourceAssets } from "../../core/projectIO";
import { getResourceName, type ProjectAsset } from "../../core/model";
import { uniqueAssetFolder } from "../../core/componentScaffold";
import {
  atlasChars,
  defaultAtlasFontSize,
  rasterizeDigitAtlas,
  type RenderedAtlas,
} from "../../core/fontAtlas";

const COLOR_PRESETS = ["#ffffff", "#000000", "#f5a623", "#ff5252", "#4da3ff", "#5dd39e"];

function frameFileName(char: string): string {
  if (char === "-") return "minus.png";
  if (char === ".") return "dot.png";
  return `${char}.png`;
}

export interface FontAtlasDialogProps {
  open: boolean;
  /** 要绑定图集的数字组件。 */
  targetResourceId: string;
  /** 已有图集就替换它的帧；没有则新建一个并绑定。 */
  arrayId: string | null;
  projectDirectory: FileSystemDirectoryHandle | null;
  onClose: () => void;
  onGenerated: (arrayName: string) => void;
}

export function FontAtlasDialog({
  open,
  targetResourceId,
  arrayId,
  projectDirectory,
  onClose,
  onGenerated,
}: FontAtlasDialogProps) {
  const project = useEditorStore((state) => state.project);
  const addResourceWithChildren = useEditorStore((state) => state.addResourceWithChildren);
  const setChildSources = useEditorStore((state) => state.setChildSources);
  const updateResource = useEditorStore((state) => state.updateResource);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);

  const [fontName, setFontName] = useState<string | null>(null);
  const [fontBytes, setFontBytes] = useState<Uint8Array | null>(null);
  const [color, setColor] = useState("#ffffff");
  const [size, setSize] = useState(() => defaultAtlasFontSize(Math.min(project.canvas.width, project.canvas.height)));
  const [frameCount, setFrameCount] = useState(12);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ frames: RenderedAtlas; urls: string[] } | null>(null);
  const previewUrls = useRef<string[]>([]);
  const generation = useRef(0);

  const clearPreview = useCallback(() => {
    previewUrls.current.forEach((url) => URL.revokeObjectURL(url));
    previewUrls.current = [];
    setPreview(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSize(defaultAtlasFontSize(Math.min(project.canvas.width, project.canvas.height)));
    return () => { clearPreview(); };
    // 只在打开时重置字号；草稿（字体/颜色）保留，方便连续微调。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** 字体/颜色/字号/帧数任一变化就重新栅格化一次预览（带标记，丢弃过期结果）。 */
  useEffect(() => {
    if (!open || !fontBytes) return;
    const token = ++generation.current;
    setBusy("正在栅格化…");
    setError(null);
    void rasterizeDigitAtlas(fontBytes, { size, color, frameCount })
      .then((rendered) => {
        if (token !== generation.current) return;
        clearPreview();
        const urls = rendered.frames.map((bytes) => URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: "image/png" })));
        previewUrls.current = urls;
        setPreview({ frames: rendered, urls });
        setBusy(null);
      })
      .catch((failure) => {
        if (token !== generation.current) return;
        setBusy(null);
        setError(failure instanceof Error ? failure.message : "生成失败");
      });
  }, [open, fontBytes, size, color, frameCount, clearPreview]);

  if (!open) return null;

  const pickFont = async () => {
    setBusy("正在打开手机文件选择器…");
    try {
      const picked = await pickFilesFromDevice({ mime: "*/*", multiple: false });
      if (!picked || picked.length === 0) {
        setBusy(null);
        return;
      }
      const entry = picked[0]!;
      if (!/\.(ttf|otf|woff2?|ttc)$/i.test(entry.name)) {
        setBusy(null);
        setError(`「${entry.name}」看着不是字体文件，请选 .ttf / .otf`);
        return;
      }
      setFontName(entry.name);
      setFontBytes(entry.bytes);
      setError(null);
    } catch (failure) {
      setBusy(null);
      setError(failure instanceof Error ? failure.message : "读取字体失败");
    }
  };

  const apply = async () => {
    if (!preview) return;
    setBusy("正在写入工程…");
    try {
      const state = useEditorStore.getState();
      const folder = uniqueAssetFolder(state.project, "generated/font-atlas");
      const assets: ProjectAsset[] = [];
      const paths: string[] = [];
      for (const [index, bytes] of preview.frames.frames.entries()) {
        const path = `${folder}/${frameFileName(preview.frames.chars[index]!)}`;
        const asset = await createProjectAssetFromBytes(path, bytes);
        assets.push(asset);
        paths.push(path);
      }
      // 先入库，再写盘（手机目录写失败不影响工程可用）。
      const folders = new Set(state.project.assetFolders);
      for (const path of paths) folders.add(path.split("/").slice(0, -1).join("/"));
      replaceAssetLibrary(
        { ...state.project.assets, ...Object.fromEntries(assets.map((asset) => [asset.path, asset])) },
        [...folders].filter(Boolean).sort(),
      );
      if (projectDirectory) {
        try {
          await writeResourceAssets(projectDirectory, assets);
        } catch (failure) {
          toast(`图集已加入工程，但写入手机目录失败：${failure instanceof Error ? failure.message : "未知错误"}`);
        }
      }

      if (arrayId) {
        setChildSources(arrayId, paths);
        const array = useEditorStore.getState().project.resources.find((entry) => entry.id === arrayId);
        toast(`已替换图集「${array ? getResourceName(array) : ""}」的 ${paths.length} 帧`);
        onGenerated(array ? getResourceName(array) : "");
      } else {
        const created = addResourceWithChildren("ImageArray", { name: "数字图集" }, paths.map((src) => ({ src })));
        const array = useEditorStore.getState().project.resources.find((entry) => entry.id === created);
        if (!array) throw new Error("图集创建失败");
        updateResource(targetResourceId, "ref", `@${getResourceName(array)}`);
        toast(`已生成 ${paths.length} 帧数字图集，并绑定到组件`);
        onGenerated(getResourceName(array));
      }
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "写入工程失败");
    } finally {
      setBusy(null);
    }
  };

  const plan = preview?.frames.plan;
  const sample = atlasChars(frameCount).join("");

  // 修复（2026-12-07，2.1.1）：与抠图对话框同一处层叠上下文问题 ——
  // 生成图集的对话框原先挂在属性抽屉内部，抽屉的把手会压在对话框上面，
  // 而且 `.font-atlas-dialog` 的固定宽度在手机上比父容器宽，右侧内容溢出屏幕。
  // 现在统一 portal 到 body，宽度/内边距交给 styles.css 的移动端规则。
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="modal command-dialog font-atlas-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="用字体生成数字图集"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="font-atlas-head">
          <div>
            <strong>用 TTF 字体生成数字图集</strong>
            <span>{arrayId ? "替换现有图集的帧序" : "新建图集并绑定到当前组件"}</span>
          </div>
          <button type="button" className="mv-icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </header>

        <div className="font-atlas-body">
          <button type="button" className="mv-primary-btn" onClick={() => { void pickFont(); }} disabled={busy !== null}>
            {busy ? <Loader2 size={16} className="spin" /> : <Smartphone size={16} />}
            {fontName ? `已选：${fontName}` : "从手机选字体文件（.ttf / .otf）"}
          </button>

          <div className="font-atlas-row">
            <label>
              颜色
              <input type="color" value={color} onChange={(event) => setColor(event.target.value)} />
            </label>
            <div className="font-atlas-presets">
              {COLOR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`font-atlas-swatch${preset === color ? " is-active" : ""}`}
                  style={{ background: preset }}
                  aria-label={`颜色 ${preset}`}
                  onClick={() => setColor(preset)}
                />
              ))}
            </div>
          </div>

          <div className="font-atlas-row">
            <label>
              字号 {size}px
              <input
                type="range"
                min={12}
                max={Math.max(48, Math.min(240, Math.round(Math.min(project.canvas.width, project.canvas.height) * 0.4)))}
                value={size}
                onChange={(event) => setSize(Number(event.target.value))}
              />
            </label>
          </div>

          <div className="font-atlas-row font-atlas-frames">
            <span>帧数</span>
            {[10, 11, 12].map((count) => (
              <button
                key={count}
                type="button"
                className={`font-atlas-chip${count === frameCount ? " is-active" : ""}`}
                onClick={() => setFrameCount(count)}
              >
                {count} 帧
              </button>
            ))}
            <small>{frameCount >= 12 ? "含小数点" : frameCount >= 11 ? "含负号" : "只有数字"}</small>
          </div>

          {error ? (
            <p className="font-atlas-error"><AlertTriangle size={14} />{error}</p>
          ) : null}

          {preview ? (
            <div className="font-atlas-preview">
              <div className="font-atlas-meta">
                <Type size={14} />
                帧尺寸 {plan?.frameWidth}×{plan?.frameHeight} · 基线 {plan?.baseline}
                <span>（{plan?.chars.length} 帧同尺寸）</span>
              </div>
              <div className="font-atlas-strip">
                {preview.urls.map((url, index) => (
                  <span key={index}>
                    <img src={url} alt={preview.frames.chars[index]} />
                    <small>{preview.frames.chars[index]}</small>
                  </span>
                ))}
              </div>
              <p className="font-atlas-hint">字符集：{sample}；每个字符一张同尺寸 PNG，基线一致</p>
            </div>
          ) : null}

          {frameCount >= 12 ? (
            <p className="font-atlas-hint">12 帧里的最后一张是小数点，只有组件的「小数位」大于 0 时才会用到。</p>
          ) : null}
        </div>

        <footer className="font-atlas-actions">
          <button type="button" className="secondary-button" onClick={onClose}>取消</button>
          <button type="button" className="mv-primary-btn" disabled={!preview || busy !== null} onClick={() => { void apply(); }}>
            {busy === "正在写入工程…" ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
            {arrayId ? "替换图集帧序" : "生成并绑定"}
          </button>
        </footer>

        {busy ? (
          <p className="font-atlas-busy"><Loader2 size={14} className="spin" />{busy}</p>
        ) : null}
      </section>
    </div>,
    document.body,
  );
}
