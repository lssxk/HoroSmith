/**
 * 新增文件（HoroSmith 2026-12-05）：手机端顶栏。
 * 新增（HoroSmith 2026-12-10，新手改造）：
 *  - 顶栏只留「返回 / 表盘名 / 撤销 / 重做 / 保存 / 更多」，去掉与底部「导出」重复的图标，
 *    小屏上表盘名不再被挤成省略号；
 *  - 表盘名下方直接写「已保存 / 保存中… / 未保存」，新手不用理解小红点代表什么。
 */
import { ArrowLeft, Loader2, MoreHorizontal, Redo2, Save, Undo2 } from "lucide-react";

export interface MobileTopBarProps {
  projectName: string;
  deviceLabel: string;
  dirty: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onOpenProject: () => void;
  onBack: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onMore: () => void;
}

export function MobileTopBar(props: MobileTopBarProps) {
  const saveState = props.saving ? "保存中…" : props.dirty ? "未保存" : "已保存";
  return (
    <header className="mv-topbar">
      <button type="button" className="mv-icon-btn" onClick={props.onBack} aria-label="返回首页" title="返回首页（关闭当前表盘）">
        <ArrowLeft size={20} />
      </button>
      <button type="button" className="mv-project-btn" onClick={props.onOpenProject} title="编辑表盘信息">
        <span className="mv-project-name">{props.projectName}</span>
        <span className={`mv-project-sub${props.dirty ? " is-dirty" : ""}`}>
          {props.deviceLabel}
          <em className="mv-save-state">{props.saving ? <Loader2 size={11} className="spin" /> : null}{saveState}</em>
        </span>
      </button>
      <div className="mv-topbar-actions">
        <button type="button" className="mv-icon-btn" disabled={!props.canUndo} onClick={props.onUndo} aria-label="撤销"><Undo2 size={19} /></button>
        <button type="button" className="mv-icon-btn" disabled={!props.canRedo} onClick={props.onRedo} aria-label="重做"><Redo2 size={19} /></button>
        <button
          type="button"
          className={`mv-icon-btn${props.dirty ? " is-accent" : ""}`}
          disabled={props.saving}
          onClick={props.onSave}
          aria-label="保存工程"
          title={props.dirty ? "保存工程（含预览图）" : "所有修改已自动保存"}
        >
          {props.saving ? <Loader2 size={19} className="spin" /> : <Save size={19} />}
        </button>
        <button type="button" className="mv-icon-btn" onClick={props.onMore} aria-label="更多"><MoreHorizontal size={20} /></button>
      </div>
    </header>
  );
}
