/**
 * 新增文件（HoroSmith 2026-12-05）：手机端「添加组件」。
 *
 * 旧流程：资源页 → 添加资源 → 选中资源 → 属性面板 → 放到画布中心（4 步，且图片没有 src 时看不见）。
 * 新流程：一个面板选类型 → 需要图片的当场从手机/素材库选图 → 自动按真实尺寸居中落到画布并选中。
 * 完整类型列表仍在「更多组件」（不删功能）。
 *
 * 新增（HoroSmith 2026-12-10，dev.14）：真机反馈「没有分钟、秒钟组件的添加方式」——
 * 以前「数字时间」只会建小时（timeHour），想加分钟/秒得自己进属性面板改成 timeMinute。
 * 现在点「数字时间」先问「显示哪一项」（小时 / 分钟 / 秒），建好就是对的指标。
 *
 * 修改（HoroSmith 2026-12-07，2.1.1，真机反馈）：
 *  - 点「小时 / 分钟 / 秒」不再**自动**铺一套数字图，而是先弹属性菜单：
 *    「自动配数字图」开关 + 生成颜色（默认关，想用自己图的人不用先删）；
 *  - 添加页新增「日期」（星期 / 年 / 月 / 日）与「指针」（时针 / 分针 / 秒针）组件。
 */
import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CalendarDays,
  ChevronRight,
  Circle,
  Clapperboard,
  Clock,
  Compass,
  Image as ImageIcon,
  Loader2,
  Minus,
  Plus,
  Sparkles,
  Smartphone,
  Type,
  X,
} from "lucide-react";
import type { Attributes, ProjectAsset, WatchfaceProject } from "../../core/model";
import { isImageAsset, type ResourceType } from "../../core/model";
import { useEditorStore } from "../../store/editorStore";
import { filesFromPicked, importFilesToProject } from "../../core/assetImport";
import { addComponentWithDefaults, addTextComponentWithSource, componentNeedsDefaultAssets } from "../../core/componentSetup";
import { pickFilesFromDevice, toast } from "../../core/fs/hostBridge";

interface QuickType {
  key: string;
  label: string;
  description: string;
  icon: typeof ImageIcon;
  type?: ResourceType;
  attrs?: Attributes;
  hasImage?: boolean;
  more?: boolean;
  /** 打开二级选择页（时间 / 日期 / 指针）。 */
  view?: QuickAddView;
  /** 新增（2.1.1 修订）：视频 → 帧动画（动态壁纸）。 */
  video?: boolean;
}

/** 「数字时间」的三种指标：小时 / 分钟 / 秒。 */
const TIME_TYPES: { key: string; label: string; description: string; source: string }[] = [
  { key: "hour", label: "小时", description: "12 小时制按系统设置显示", source: "timeHour" },
  { key: "minute", label: "分钟", description: "两位数字，跟手表同步", source: "timeMinute" },
  { key: "second", label: "秒", description: "会动的秒数字", source: "timeSecond" },
];

/** 日期组件：星期 / 年 / 月 / 日。数据源用 vela 指标名（见 device-definition/data-sources/vela.json）。 */
const DATE_TYPES: { key: string; label: string; description: string; source: string; attrs: Attributes }[] = [
  { key: "week", label: "星期", description: "显示「周一」这类中文星期", source: "dateWeekStringShortCN", attrs: { string: "%d", w: "120", h: "40", fontSize: "28" } },
  { key: "year", label: "年", description: "四位年份，例如 2026", source: "dateYear", attrs: { string: "%d", w: "96", h: "40", fontSize: "28" } },
  { key: "month", label: "月", description: "当前月份 1–12", source: "dateMonth", attrs: { string: "%d", w: "64", h: "40", fontSize: "28" } },
  { key: "day", label: "日", description: "当前日期 1–31", source: "dateDay", attrs: { string: "%d", w: "64", h: "40", fontSize: "28" } },
];

/**
 * 指针组件：时 / 分 / 秒。
 * `valueRange` 按实测口径（`docs/format/payload-field-map.md` §5）：时 = 24、分/秒 = 60；
 * 指针图由 componentSetup 自动生成（底色可选），轴点取图片底部中心（见 pointerGeometry）。
 */
const POINTER_TYPES: { key: string; label: string; description: string; source: string; valueRange: string }[] = [
  { key: "hour", label: "时针", description: "24 小时制转一圈", source: "timeHour", valueRange: "24" },
  { key: "minute", label: "分针", description: "60 分钟转一圈", source: "timeMinute", valueRange: "60" },
  { key: "second", label: "秒针", description: "60 秒转一圈", source: "timeSecond", valueRange: "60" },
];

const COLOR_PRESETS = ["#ffffff", "#000000", "#df5a38", "#287272", "#f5a623", "#4da3ff"];

const QUICK_TYPES: QuickType[] = [
  { key: "image", label: "图片", description: "放一张贴图，可以当场从手机选", icon: ImageIcon, hasImage: true },
  { key: "text", label: "文字", description: "写一句话，字号颜色都能改", icon: Type, type: "DataItemText", attrs: { string: "文字", w: "120", h: "40", fontSize: "28" } },
  { key: "number", label: "数字时间", description: "小时 / 分钟 / 秒，可选是否自动配数字图", icon: Activity, type: "DataItemImageNumber", view: "time" },
  { key: "date", label: "日期", description: "星期 / 年 / 月 / 日", icon: CalendarDays, view: "date" },
  { key: "pointer", label: "指针", description: "时针 / 分针 / 秒针", icon: Compass, view: "pointer" },
  { key: "arc", label: "进度环", description: "电量 / 步数圆弧，底图已自动生成", icon: Circle, type: "DataItemArcProgressBar" },
  { key: "line", label: "进度条", description: "一条直线进度条，底图已自动生成", icon: Minus, type: "DataItemLineProgressBar" },
  // 修改（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：「更多组件…」改名「高级」。
  { key: "video", label: "动图（视频）", description: "≤3 秒视频按帧切成图集做动态壁纸", icon: Clapperboard, video: true },
  { key: "more", label: "高级", description: "图集、槽位、组合等完整组件列表", icon: Sparkles, more: true },
];

function imageAssets(project: WatchfaceProject): ProjectAsset[] {
  return Object.values(project.assets).filter(isImageAsset);
}

export type QuickAddView = "types" | "image" | "time" | "date" | "pointer" | "time-options";

export interface QuickAddSheetProps {
  open: boolean;
  projectDirectory: FileSystemDirectoryHandle | null;
  onClose: () => void;
  onCreated: () => void;
  onOpenFullList: () => void;
  /** 新增（2.1.1 修订）：打开「视频 → 帧动画」对话框。 */
  onOpenVideoAtlas?: () => void;
  /** 打开时直接进入哪一屏（空画布引导「添加图片」会直接跳选图）。 */
  initialView?: QuickAddView;
}

export function QuickAddSheet({ open, projectDirectory, onClose, onCreated, onOpenFullList, onOpenVideoAtlas, initialView = "types" }: QuickAddSheetProps) {
  const project = useEditorStore((state) => state.project);
  const addResourceToCanvas = useEditorStore((state) => state.addResourceToCanvas);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const [view, setView] = useState<QuickAddView>(initialView);
  const [busy, setBusy] = useState<string | null>(null);
  // 新增（2.1.1）：「添加时间」的属性菜单状态。默认不自动配素材（真机反馈：不想被自动铺图）。
  const [pendingTime, setPendingTime] = useState<(typeof TIME_TYPES)[number] | null>(null);
  const [autoAssets, setAutoAssets] = useState(false);
  const [assetColor, setAssetColor] = useState("#ffffff");
  // 指针图颜色（同样可选，默认白色）。
  const [pointerColor, setPointerColor] = useState("#ffffff");

  useEffect(() => {
    if (open) {
      setView(initialView);
      setBusy(null);
      setPendingTime(null);
    }
  }, [open, initialView]);

  const images = useMemo(() => imageAssets(project), [project]);

  if (!open) return null;

  const finish = () => {
    onCreated();
    onClose();
  };

  const addSimple = (
    definition: { label: string; type?: ResourceType; attrs?: Attributes },
    attrs?: Attributes,
    options?: { autoAssets?: boolean; assetColor?: string },
  ) => {
    if (!definition.type) return;
    const mergedAttrs = attrs ?? definition.attrs;
    const needsAssets = componentNeedsDefaultAssets(definition.type) && options?.autoAssets !== false;
    if (!needsAssets) {
      try {
        addResourceToCanvas(definition.type, mergedAttrs);
        toast(
          options?.autoAssets === false && componentNeedsDefaultAssets(definition.type)
            ? `已添加${definition.label}；稍后在「属性 → 所需素材」里选择或生成图片`
            : `已添加${definition.label}，拖动到想要的位置`,
        );
        finish();
      } catch (error) {
        toast(error instanceof Error ? error.message : "添加失败");
      }
      return;
    }
    setBusy("正在生成默认素材…");
    void addComponentWithDefaults(definition.type, {
      projectDirectory,
      attrs: mergedAttrs,
      autoAssets: options?.autoAssets,
      assetColor: options?.assetColor,
    })
      .then(() => {
        toast(`已添加${definition.label}，并自动配好了素材`);
        finish();
      })
      .catch((error) => {
        toast(error instanceof Error ? error.message : "添加失败");
      })
      .finally(() => setBusy(null));
  };

  const addDateComponent = (entry: (typeof DATE_TYPES)[number]) => {
    try {
      addTextComponentWithSource(entry.source, entry.attrs);
      toast(`已添加「${entry.label}」组件，拖动到想要的位置`);
      finish();
    } catch (error) {
      toast(error instanceof Error ? error.message : "添加失败");
    }
  };

  const addPointerComponent = (entry: (typeof POINTER_TYPES)[number]) => {
    setBusy("正在生成指针图片…");
    void addComponentWithDefaults("DataItemPointer", {
      projectDirectory,
      attrs: {
        source: entry.source,
        valueRange: entry.valueRange,
        valueStart: "0",
        angleStart: "0",
        angleRange: "360",
      },
      assetColor: pointerColor,
    })
      .then(() => {
        toast(`已添加${entry.label}，拖动到想要的位置`);
        finish();
      })
      .catch((error) => {
        toast(error instanceof Error ? error.message : "添加失败");
      })
      .finally(() => setBusy(null));
  };

  const addImage = (path: string) => {
    try {
      addResourceToCanvas("Image", { src: path });
      toast("已添加图片，拖动调整位置，属性面板可缩放");
      finish();
    } catch (error) {
      toast(error instanceof Error ? error.message : "添加失败");
    }
  };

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
      addResourceToCanvas("Image", { src: result.paths[0] });
      toast(`已导入 ${result.paths.length} 个素材，并放到画布`);
      finish();
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入失败");
      setBusy(null);
    }
  };

  const title = view === "image"
    ? "选择图片"
    : view === "time"
      ? "显示哪一项时间"
      : view === "time-options"
        ? "时间数字的属性"
        : view === "date"
          ? "添加日期组件"
          : view === "pointer"
            ? "添加指针组件"
            : "添加组件";

  const colorRow = (value: string, onChange: (next: string) => void, label: string) => (
    <div className="mv-option-color-row">
      <span className="mv-option-color-label">{label}</span>
      <div className="mv-option-swatches">
        {COLOR_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className={`mv-option-swatch${preset.toLowerCase() === value.toLowerCase() ? " is-active" : ""}`}
            style={{ background: preset }}
            aria-label={`颜色 ${preset}`}
            onClick={() => onChange(preset)}
          />
        ))}
        <input
          type="color"
          className="mv-option-color-input"
          value={value}
          aria-label="自定义颜色"
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </div>
  );

  // 修复（HoroSmith 2026-12-09，dev.11）：点上方空白处才收起，且不穿透到后面的控件。
  // 旧实现用 onPointerDown 关闭：手指按下就把面板摘掉，随后的 click 会落到刚露出来的
  // 元素上（画布、底部「+」，甚至把面板重新打开）。改成 onClick：面板在整个点击期间都在，
  // 事件只会命中遮罩本身，后面的按钮收不到。
  return (
    <div className="mv-sheet-backdrop" role="presentation" onClick={onClose}>
      <section
        className="mv-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="添加组件"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="mv-sheet-head">
          <span className="mv-sheet-grip" aria-hidden="true" />
          <h2>{title}</h2>
          <button type="button" className="mv-icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </header>

        {busy ? (
          <div className="mv-sheet-busy"><Loader2 size={18} className="spin" /><span>{busy}</span></div>
        ) : null}

        {view === "types" ? (
          <div className="mv-sheet-body">
            <p className="mv-sheet-hint">点一下就会放到画布中间，然后直接拖动摆位置。</p>
            <div className="mv-type-grid">
              {QUICK_TYPES.map((definition) => {
                const Icon = definition.icon;
                return (
                  <button
                    key={definition.key}
                    type="button"
                    className="mv-type-card"
                    onClick={() => {
                      if (definition.more) {
                        onOpenFullList();
                        onClose();
                        return;
                      }
                      if (definition.video) {
                        onOpenVideoAtlas?.();
                        onClose();
                        return;
                      }
                      if (definition.view) {
                        setView(definition.view);
                        return;
                      }
                      if (definition.hasImage) setView("image");
                      else addSimple(definition);
                    }}
                  >
                    <span className="mv-type-icon"><Icon size={20} /></span>
                    <strong>{definition.label}</strong>
                    <small>{definition.description}</small>
                    <ChevronRight size={15} className="mv-type-arrow" />
                  </button>
                );
              })}
            </div>
            <p className="mv-sheet-foot-hint">
              数字的「哪张图代表哪个数字」可以在属性的「所需图集」里核对；也可以用手机里的字体生成一套。
            </p>
          </div>
        ) : view === "time" ? (
          <div className="mv-sheet-body">
            <p className="mv-sheet-hint">选一个时间指标，下一步可以选是否自动配数字图。想换指标可在「属性 → 数据源」里改。</p>
            <div className="mv-type-grid">
              {TIME_TYPES.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  className="mv-type-card"
                  onClick={() => {
                    setPendingTime(entry);
                    setView("time-options");
                  }}
                >
                  <span className="mv-type-icon"><Clock size={20} /></span>
                  <strong>{entry.label}</strong>
                  <small>{entry.description}</small>
                  <ChevronRight size={15} className="mv-type-arrow" />
                </button>
              ))}
            </div>
            <button className="mv-ghost-btn" onClick={() => setView("types")}>返回上一页</button>
          </div>
        ) : view === "time-options" && pendingTime ? (
          <div className="mv-sheet-body">
            <div className="mv-option-summary">
              <span className="mv-type-icon"><Clock size={20} /></span>
              <div>
                <strong>添加「{pendingTime.label}」数字组件</strong>
                <small>数据源：{pendingTime.description}</small>
              </div>
            </div>

            <button
              type="button"
              className={`mv-option-toggle${autoAssets ? " is-on" : ""}`}
              role="switch"
              aria-checked={autoAssets}
              onClick={() => setAutoAssets((value) => !value)}
            >
              <span className="mv-option-toggle-track"><span className="mv-option-toggle-knob" /></span>
              <span className="mv-option-toggle-text">
                <strong>自动配数字图</strong>
                <small>{autoAssets ? "会生成 0-9 / 负号 / 小数点整套数字图并绑定" : "不生成素材，稍后可在属性里选自己的图"}</small>
              </span>
            </button>

            {autoAssets ? colorRow(assetColor, setAssetColor, "数字颜色") : null}

            <p className="mv-sheet-hint">
              {autoAssets
                ? "生成的图会放进工程的 generated/digits 目录，导出时按这个颜色跟表盘一起打包。"
                : "不自动配素材时，这个数字组件暂时不显示；在「属性 → 所需素材」里选一张图或生成图集即可。"}
            </p>

            <button
              type="button"
              className="mv-primary-btn"
              disabled={busy !== null}
              onClick={() => addSimple(
                { label: `${pendingTime.label}数字`, type: "DataItemImageNumber" },
                { source: pendingTime.source },
                { autoAssets, assetColor },
              )}
            >
              {busy ? <Loader2 size={16} className="spin" /> : <Plus size={16} />}
              添加到画布
            </button>
            <button className="mv-ghost-btn" onClick={() => setView("time")}>返回上一页</button>
          </div>
        ) : view === "date" ? (
          <div className="mv-sheet-body">
            <p className="mv-sheet-hint">日期组件是文字组件，字号 / 颜色可以在属性面板里改。</p>
            <div className="mv-type-grid">
              {DATE_TYPES.map((entry) => (
                <button key={entry.key} type="button" className="mv-type-card" onClick={() => addDateComponent(entry)}>
                  <span className="mv-type-icon"><CalendarDays size={20} /></span>
                  <strong>{entry.label}</strong>
                  <small>{entry.description}</small>
                  <ChevronRight size={15} className="mv-type-arrow" />
                </button>
              ))}
            </div>
            <button className="mv-ghost-btn" onClick={() => setView("types")}>返回上一页</button>
          </div>
        ) : view === "pointer" ? (
          <div className="mv-sheet-body">
            <p className="mv-sheet-hint">指针图会自动生成一根白色圆头指针；轴点在图片底部中心，拖动到表盘中心即可。</p>
            {colorRow(pointerColor, setPointerColor, "指针颜色")}
            <div className="mv-type-grid">
              {POINTER_TYPES.map((entry) => (
                <button key={entry.key} type="button" className="mv-type-card" disabled={busy !== null} onClick={() => addPointerComponent(entry)}>
                  <span className="mv-type-icon"><Compass size={20} /></span>
                  <strong>{entry.label}</strong>
                  <small>{entry.description}</small>
                  <ChevronRight size={15} className="mv-type-arrow" />
                </button>
              ))}
            </div>
            <button className="mv-ghost-btn" onClick={() => setView("types")}>返回上一页</button>
          </div>
        ) : (
          <div className="mv-sheet-body">
            <button className="mv-primary-btn" onClick={() => { void importFromPhone(); }}>
              <Smartphone size={18} />从手机选择图片
            </button>
            {images.length > 0 ? (
              <>
                <p className="mv-sheet-hint">或者用已经导入过的图片：</p>
                <div className="mv-asset-grid">
                  {images.map((asset) => (
                    <button key={asset.path} type="button" className="mv-asset-tile" onClick={() => addImage(asset.path)}>
                      <img src={asset.url} alt="" loading="lazy" />
                      <span>{asset.path.split("/").at(-1)}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="mv-sheet-empty">还没有导入过图片，用上面的按钮选一张。</p>
            )}
            <button className="mv-ghost-btn" onClick={() => setView("types")}>返回上一页</button>
          </div>
        )}
      </section>
    </div>
  );
}
