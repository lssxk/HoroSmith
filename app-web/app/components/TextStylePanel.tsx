/**
 * 新增文件（HoroSmith 2026-12-05，dev.5）：文字组件的「文字样式」面板。
 *
 * 之前文字组件的 fontId / fontSize / fontWeight / color / letterSpace …
 * 全部混在「基础属性」的长表单里（手机上一屏放不下，还分不清哪几个是样式），
 * 用户反馈「文字样式自定义」找不到。这里把样式字段单独做成一块：
 * 字体、字号、字重、颜色、不透明度、字间距/行间距、对齐、普通/圆弧、旋转，
 * 每一项都是手机可点的大控件，并且顶部有实时预览。
 *
 * 面板只负责展示与调用 onChange（Inspector 里的 changeResource 仍统一处理
 * 普通/圆弧切换时清字段的确认逻辑），不直接改 store。
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2, Type, Upload } from "lucide-react";
import { getResourceName, type WatchfaceResource } from "../core/model";
import { TextView } from "./renderers/TextAndNumberRenderer";
import { useEditorStore } from "../store/editorStore";
import {
  activateCustomFont,
  customFontAssets,
  deactivateCustomFont,
  editorFontOf,
  isCustomFontAsset,
  withEditorFont,
} from "../core/customFonts";
import { filesFromPicked, importFilesToProject } from "../core/assetImport";
import { pickFilesFromDevice, toast } from "../core/fs/hostBridge";

/**
 * 表盘字体选项：`value` 写进 `resource.bin` 的 `fontId`，**由手表用自带字体渲染**，
 * 不是本项目分发的字体资源（编号表见 `app/core/compiler/resources.ts` 的 `FONT_IDS`）。
 * 合规修复（dev.14）：App 不再随包 MiSans，预览统一用 Noto Sans，因此这里只改"选哪台设备字体"，
 * 预览外观不再随选项变化（选项本身是格式数据，不能删）。
 */
const FONT_OPTIONS = [
  { value: "misans", label: "MiSans" },
  { value: "misanslatin", label: "MiSans 拉丁" },
  { value: "misansw", label: "MiSans 宽体" },
  { value: "misanstc", label: "MiSans 繁体" },
  { value: "notosans", label: "Noto Sans" },
] as const;

const WEIGHT_OPTIONS = [
  { value: "thin", label: "极细" },
  { value: "extralight", label: "特细" },
  { value: "light", label: "细" },
  { value: "regular", label: "常规" },
  { value: "normal", label: "常规（normal）" },
  { value: "medium", label: "中等" },
  { value: "demibold", label: "半粗（demi）" },
  { value: "semibold", label: "半粗" },
  { value: "bold", label: "粗" },
  { value: "heavy", label: "特粗" },
] as const;

const LONG_MODE_OPTIONS = [
  { value: "wrap", label: "换行" },
  { value: "dots", label: "省略号" },
  { value: "scroll", label: "滚动" },
  { value: "scroll_circular", label: "循环滚动" },
  { value: "clip", label: "裁切" },
] as const;

const ALIGN_OPTIONS = [
  { value: "left", label: "左对齐" },
  { value: "center", label: "居中" },
  { value: "right", label: "右对齐" },
] as const;

const VERTICAL_OPTIONS = [
  { value: "top", label: "顶部" },
  { value: "center", label: "居中" },
  { value: "bottom", label: "底部" },
] as const;

const COLOR_SWATCHES = ["#ffffff", "#000000", "#287272", "#f5a623", "#ff4d4f", "#7c3aed", "#38a096"];

const SIZE_PRESETS = [16, 20, 24, 28, 32, 40, 48, 64];

interface TextStylePanelProps {
  resource: WatchfaceResource;
  onChange: (key: string, value: string) => void;
  /** 新增（2.1.1 修订）：导入自定义 TTF/OTF 时需要写进工程目录。 */
  projectDirectory?: FileSystemDirectoryHandle | null;
}

function commitNumber(
  raw: string,
  fallback: number,
  onChange: (value: string) => void,
  bounds?: { min?: number; max?: number },
): void {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    onChange(String(fallback));
    return;
  }
  let next = parsed;
  if (bounds?.min !== undefined) next = Math.max(bounds.min, next);
  if (bounds?.max !== undefined) next = Math.min(bounds.max, next);
  onChange(String(Math.round(next)));
}

function NumberControl({
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  hint,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  hint?: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  const useRange = min !== undefined && max !== undefined;
  const commit = () => commitNumber(draft, value, (next) => {
    setDraft(next);
    onChange(next);
  }, { min, max });
  return (
    <div className="ts-field">
      <div className="ts-label-row">
        <span className="ts-label">{label}</span>
        {hint ? <small className="ts-hint">{hint}</small> : null}
      </div>
      <div className="ts-range-row">
        {useRange ? (
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={Number(draft) || 0}
            onChange={(event) => setDraft(event.target.value)}
            onPointerUp={commit}
            onKeyUp={commit}
            aria-label={label}
          />
        ) : null}
        <div className="ts-number-wrap">
          <input
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={step}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            aria-label={label}
          />
          {suffix ? <span className="ts-suffix">{suffix}</span> : null}
        </div>
      </div>
    </div>
  );
}

function Chips({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  hint?: string;
}) {
  return (
    <div className="ts-field">
      <div className="ts-label-row">
        <span className="ts-label">{label}</span>
        {hint ? <small className="ts-hint">{hint}</small> : null}
      </div>
      <div className="ts-chips">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`ts-chip${value === option.value ? " is-active" : ""}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * 新增（HoroSmith 2026-12-07，2.1.1 修订）：自定义字体选择器。
 *
 * 说明口径（不能骗用户）：`resource.bin` 的文字只有「手表内置字体编号」这一个字段，
 * 第三方字体装不进表盘包。所以这里选中的字体**只在编辑器预览里生效**，
 * UI 里也直说了这一点；想在手表中看到自己的字体，得把文字转成图片组件（或数字图集）。
 */
function CustomFontPicker({
  resource,
  projectDirectory,
}: {
  resource: WatchfaceResource;
  projectDirectory?: FileSystemDirectoryHandle | null;
}) {
  const project = useEditorStore((state) => state.project);
  const updateDescription = useEditorStore((state) => state.updateDescription);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const [busy, setBusy] = useState(false);
  const resourceName = getResourceName(resource);
  const fonts = useMemo(() => customFontAssets(project), [project.assets]);
  const selected = editorFontOf(project, resourceName);

  const choose = async (path: string | undefined) => {
    // 先注册字体再写工程数据：updateDescription 会触发一次重渲染，
    // 此时字体族已经在注册表里，预览才会立刻换成用户字体。
    if (!path) {
      deactivateCustomFont(resourceName);
      updateDescription("editorFonts", withEditorFont(project, resourceName, undefined));
      return;
    }
    const asset = project.assets[path];
    if (asset) {
      const family = await activateCustomFont(resourceName, asset);
      if (!family) {
        toast("字体加载失败：这个文件可能不是有效的 TTF/OTF");
        return;
      }
    }
    updateDescription("editorFonts", withEditorFont(project, resourceName, path));
  };

  const importFont = async () => {
    setBusy(true);
    try {
      const picked = await pickFilesFromDevice({ mime: "font/ttf,font/otf,application/x-font-ttf,application/x-font-opentype" });
      if (!picked || picked.length === 0) return;
      const files = filesFromPicked(picked).filter((file) => /\.(ttf|otf)$/i.test(file.name));
      if (files.length === 0) {
        toast("请选择 .ttf 或 .otf 字体文件");
        return;
      }
      const result = await importFilesToProject({ project, files, folder: "fonts", directory: projectDirectory });
      const imported = result.paths.map((path) => result.assets[path]).filter((asset) => asset && isCustomFontAsset(asset));
      if (imported.length === 0) {
        toast("字体导入失败");
        return;
      }
      replaceAssetLibrary(result.assets, result.folders);
      const path = imported[0].path;
      const family = await activateCustomFont(resourceName, imported[0]);
      if (!family) {
        toast("字体加载失败：这个文件可能不是有效的 TTF/OTF");
        return;
      }
      updateDescription("editorFonts", withEditorFont(useEditorStore.getState().project, resourceName, path));
      toast(`已导入字体 ${path.split("/").at(-1)}，预览立刻生效`);
    } catch (error) {
      toast(error instanceof Error ? `字体导入失败：${error.message}` : "字体导入失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ts-field">
      <div className="ts-label-row">
        <span className="ts-label">我的字体（TTF/OTF）</span>
        {selected ? <small className="ts-hint">预览使用自定义字体</small> : null}
      </div>
      {fonts.length > 0 ? (
        <div className="ts-chips">
          {fonts.map((asset) => (
            <button
              key={asset.path}
              type="button"
              className={`ts-chip${selected === asset.path ? " is-active" : ""}`}
              onClick={() => { void choose(asset.path); }}
              title={asset.path}
            >
              {asset.path.split("/").at(-1)?.replace(/\.(ttf|otf)$/i, "")}
            </button>
          ))}
          {selected ? (
            <button type="button" className="ts-chip" onClick={() => { void choose(undefined); }}>
              用内置字体
            </button>
          ) : null}
        </div>
      ) : (
        <p className="ts-hint">还没有导入过字体；导入后可以在预览里用你的字形排版。</p>
      )}
      <button type="button" className="mv-ghost-btn ts-import-font-btn" disabled={busy} onClick={() => { void importFont(); }}>
        {busy ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
        {busy ? "正在导入字体…" : "导入 TTF / OTF"}
      </button>
      <p className="ts-hint">
        自定义字体只用于编辑器预览：`resource.bin` 里文字用的是手表内置字体（fontId），手表端装不了第三方字体。
        想让手表上也显示你的字体，请用「图集 / 数字图集」或把这几行字做成图片组件。
      </p>
    </div>
  );
}

export function TextStylePanel({ resource, onChange, projectDirectory }: TextStylePanelProps) {
  const attrs = resource.attrs;
  const isArc = attrs.style === "arc";
  const [text, setText] = useState(attrs.string ?? "");
  const [colorDraft, setColorDraft] = useState(attrs.color || "#ffffff");

  useEffect(() => {
    setText(attrs.string ?? "");
  }, [attrs.string]);
  useEffect(() => {
    setColorDraft(attrs.color || "#ffffff");
  }, [attrs.color]);

  // 文本内容做 400ms 防抖，避免每敲一个字就写一次撤销栈。
  useEffect(() => {
    const current = attrs.string ?? "";
    if (text === current) return;
    const timer = window.setTimeout(() => {
      onChange("string", text);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [text, attrs.string, onChange]);

  const fontSize = Number(attrs.fontSize) || 20;
  const previewScale = isArc
    ? Math.min(1, 120 / Math.max(1, (Number(attrs.radius) || 50) * 2 + fontSize * 3))
    : Math.min(1, 40 / Math.max(8, fontSize));

  return (
    <section className="inspector-card text-style-card">
      <div className="inspector-card-header">
        <span className="card-title-text"><Type size={14} className="card-icon" />文字样式</span>
      </div>
      <div className="inspector-card-body">
        <div className="ts-preview" style={{ background: "#10151b" }}>
          <div className="ts-preview-scale" style={{ transform: `scale(${previewScale})` }}>
            <TextView resource={resource} now={new Date()} preview={{ color: "", elapsedMs: 0, temperatureUnit: "celsius", metrics: {} }} />
          </div>
          <span className="ts-preview-badge">实时预览{previewScale < 1 ? "（已缩小）" : ""}</span>
        </div>

        <div className="ts-field">
          <div className="ts-label-row">
            <span className="ts-label">文字内容</span>
            <small className="ts-hint">%d 会替换成数据源的值</small>
          </div>
          <textarea
            className="ts-textarea"
            rows={2}
            value={text}
            placeholder="例如 文字 或 %d"
            onChange={(event) => setText(event.target.value)}
            onBlur={() => onChange("string", text)}
          />
          <small className="ts-hint">想显示多语言文本时，也可以填 @翻译资源名。</small>
        </div>

        <Chips label="字体" value={attrs.fontId || "misans"} options={FONT_OPTIONS} onChange={(value) => onChange("fontId", value)} />

        {/* 新增（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：可以用自己导入的 TTF/OTF 字体。 */}
        <CustomFontPicker resource={resource} projectDirectory={projectDirectory} />

        <div className="ts-field">
          <div className="ts-label-row"><span className="ts-label">字号</span></div>
          <div className="ts-chips">
            {SIZE_PRESETS.map((size) => (
              <button
                key={size}
                type="button"
                className={`ts-chip${fontSize === size ? " is-active" : ""}`}
                onClick={() => onChange("fontSize", String(size))}
              >
                {size}
              </button>
            ))}
          </div>
        </div>
        <NumberControl
          label="自定义字号"
          value={fontSize}
          min={8}
          max={160}
          suffix="px"
          onChange={(value) => onChange("fontSize", value)}
        />

        <div className="ts-field">
          <div className="ts-label-row"><span className="ts-label">字重</span></div>
          <select className="ts-select" value={attrs.fontWeight || "regular"} onChange={(event) => onChange("fontWeight", event.target.value)}>
            {WEIGHT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </div>

        <div className="ts-field">
          <div className="ts-label-row"><span className="ts-label">文字颜色</span></div>
          <div className="ts-color-row">
            <input
              type="color"
              value={/^#[0-9a-f]{6}$/i.test(colorDraft) ? colorDraft : "#ffffff"}
              onChange={(event) => {
                setColorDraft(event.target.value);
                onChange("color", event.target.value);
              }}
              aria-label="文字颜色"
            />
            <input
              className="ts-color-text"
              value={colorDraft}
              onChange={(event) => setColorDraft(event.target.value)}
              onBlur={() => {
                if (/^#[0-9a-f]{6}$/i.test(colorDraft)) onChange("color", colorDraft);
                else setColorDraft(attrs.color || "#ffffff");
              }}
            />
            <div className="ts-swatches">
              {COLOR_SWATCHES.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="ts-swatch"
                  style={{ background: color }}
                  title={color}
                  onClick={() => {
                    setColorDraft(color);
                    onChange("color", color);
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <NumberControl label="不透明度" value={Number(attrs.opacity ?? 100)} min={0} max={100} suffix="%" onChange={(value) => onChange("opacity", value)} />

        <div className="ts-two-col">
          <NumberControl label="字间距" value={Number(attrs.letterSpace ?? 0)} min={-10} max={30} suffix="px" onChange={(value) => onChange("letterSpace", value)} />
          <NumberControl label="旋转" value={Number(attrs.rotation ?? 0)} min={-180} max={180} suffix="°" onChange={(value) => onChange("rotation", value)} />
        </div>

        <Chips label="对齐方式" value={attrs.align || "left"} options={ALIGN_OPTIONS} onChange={(value) => onChange("align", value)} />

        <div className="ts-field">
          <div className="ts-label-row"><span className="ts-label">布局方式</span></div>
          <div className="ts-segment">
            <button type="button" className={`ts-segment-btn${!isArc ? " is-active" : ""}`} onClick={() => onChange("style", "normal")}>普通文本</button>
            <button type="button" className={`ts-segment-btn${isArc ? " is-active" : ""}`} onClick={() => onChange("style", "arc")}>圆弧文本</button>
          </div>
        </div>

        {isArc ? (
          <>
            <div className="ts-two-col">
              <NumberControl label="圆弧半径" value={Number(attrs.radius ?? 50)} min={1} max={400} suffix="px" onChange={(value) => onChange("radius", value)} />
              <NumberControl label="圆弧跨度" value={Number(attrs.span ?? 180)} min={-360} max={360} suffix="°" onChange={(value) => onChange("span", value)} />
            </div>
            <div className="ts-two-col">
              <NumberControl label="起始角度" value={Number(attrs.startAngle ?? 0)} min={-360} max={360} suffix="°" onChange={(value) => onChange("startAngle", value)} />
              <Chips label="垂直位置" value={attrs.verticalAlign || "top"} options={VERTICAL_OPTIONS} onChange={(value) => onChange("verticalAlign", value)} />
            </div>
          </>
        ) : (
          <>
            <div className="ts-two-col">
              <NumberControl label="宽度" value={Number(attrs.w ?? 80)} min={1} max={2000} suffix="px" onChange={(value) => onChange("w", value)} />
              <NumberControl label="高度" value={Number(attrs.h ?? 30)} min={1} max={2000} suffix="px" onChange={(value) => onChange("h", value)} />
            </div>
            <div className="ts-two-col">
              <NumberControl label="行间距" value={Number(attrs.lineSpace ?? 0)} min={-10} max={40} suffix="px" onChange={(value) => onChange("lineSpace", value)} />
              <div className="ts-field">
                <span className="ts-label">溢出处理</span>
                <select className="ts-select" value={attrs.longMode || "dots"} onChange={(event) => onChange("longMode", event.target.value)}>
                  {LONG_MODE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </div>
            </div>
          </>
        )}

        <p className="inspector-hint">
          普通模式的宽/高决定文字盒子大小；圆弧模式只用半径、跨度、起始角度。
          切换布局方式时，不适用的字段会被清空（会先弹确认）。
        </p>
      </div>
    </section>
  );
}
