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
 */
import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ChevronRight,
  Circle,
  Clock,
  Image as ImageIcon,
  Loader2,
  Minus,
  Plus,
  Smartphone,
  Type,
  X,
} from "lucide-react";
import type { Attributes, ProjectAsset, WatchfaceProject } from "../../core/model";
import { isImageAsset, type ResourceType } from "../../core/model";
import { useEditorStore } from "../../store/editorStore";
import { filesFromPicked, importFilesToProject } from "../../core/assetImport";
import { addComponentWithDefaults, componentNeedsDefaultAssets } from "../../core/componentSetup";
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
}

/** 「数字时间」的三种指标：小时 / 分钟 / 秒。 */
const TIME_TYPES: { key: string; label: string; description: string; source: string }[] = [
  { key: "hour", label: "小时", description: "12 小时制按系统设置显示", source: "timeHour" },
  { key: "minute", label: "分钟", description: "两位数字，跟手表同步", source: "timeMinute" },
  { key: "second", label: "秒", description: "会动的秒数字", source: "timeSecond" },
];

const QUICK_TYPES: QuickType[] = [
  { key: "image", label: "图片", description: "放一张贴图，可以当场从手机选", icon: ImageIcon, hasImage: true },
  { key: "text", label: "文字", description: "写一句话，字号颜色都能改", icon: Type, type: "DataItemText", attrs: { string: "文字", w: "120", h: "40", fontSize: "28" } },
  { key: "number", label: "数字时间", description: "小时 / 分钟 / 秒，已自动配好数字图", icon: Activity, type: "DataItemImageNumber" },
  { key: "arc", label: "进度环", description: "电量 / 步数圆弧，底图已自动生成", icon: Circle, type: "DataItemArcProgressBar" },
  { key: "line", label: "进度条", description: "一条直线进度条，底图已自动生成", icon: Minus, type: "DataItemLineProgressBar" },
  { key: "more", label: "更多组件…", description: "指针、图集、动画等完整列表", icon: Plus, more: true },
];

function imageAssets(project: WatchfaceProject): ProjectAsset[] {
  return Object.values(project.assets).filter(isImageAsset);
}

export type QuickAddView = "types" | "image" | "time";

export interface QuickAddSheetProps {
  open: boolean;
  projectDirectory: FileSystemDirectoryHandle | null;
  onClose: () => void;
  onCreated: () => void;
  onOpenFullList: () => void;
  /** 打开时直接进入哪一屏（空画布引导「添加图片」会直接跳选图）。 */
  initialView?: QuickAddView;
}

export function QuickAddSheet({ open, projectDirectory, onClose, onCreated, onOpenFullList, initialView = "types" }: QuickAddSheetProps) {
  const project = useEditorStore((state) => state.project);
  const addResourceToCanvas = useEditorStore((state) => state.addResourceToCanvas);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const [view, setView] = useState<QuickAddView>(initialView);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setView(initialView);
      setBusy(null);
    }
  }, [open, initialView]);

  const images = useMemo(() => imageAssets(project), [project]);

  if (!open) return null;

  const finish = () => {
    onCreated();
    onClose();
  };

  const addSimple = (definition: QuickType, attrs?: Attributes) => {
    if (!definition.type) return;
    if (!componentNeedsDefaultAssets(definition.type)) {
      try {
        addResourceToCanvas(definition.type, attrs ?? definition.attrs);
        toast(`已添加${definition.label}，拖动到想要的位置`);
        finish();
      } catch (error) {
        toast(error instanceof Error ? error.message : "添加失败");
      }
      return;
    }
    setBusy("正在生成默认素材…");
    void addComponentWithDefaults(definition.type, { projectDirectory, attrs: attrs ?? definition.attrs })
      .then(() => {
        toast(`已添加${definition.label}，并自动配好了素材`);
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
          <h2>{view === "image" ? "选择图片" : view === "time" ? "显示哪一项时间" : "添加组件"}</h2>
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
                      if (definition.hasImage) setView("image");
                      else if (definition.type === "DataItemImageNumber") setView("time");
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
            <p className="mv-sheet-hint">选一个时间指标，点一下就会放到画布中间。想换成别的指标，之后在「属性 → 数据源」里改。</p>
            <div className="mv-type-grid">
              {TIME_TYPES.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  className="mv-type-card"
                  onClick={() => addSimple(
                    { key: entry.source, label: entry.label, description: entry.description, icon: Clock, type: "DataItemImageNumber" },
                    { source: entry.source },
                  )}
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
