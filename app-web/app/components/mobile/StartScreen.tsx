/**
 * 新增文件（非上游）HoroSmith 2026-12-04：
 * 移动端首页（对应 docs/ui-design.md P1 工程列表的简化版）。
 *
 * 新增（HoroSmith 2026-12-10，新手改造）：
 *  - 只保留一个主按钮（新建表盘）；「继续上次」在有记录时升为第二主按钮；
 *  - 打开已有工程 / 看示例 降为并排小按钮，不再和新建抢注意力；
 *  - 补一段「四步做好」的流程图，新手不需要先读文档；
 *  - 文案去掉「资源包 / 工程目录 / 自造素材」这类术语。
 */
import { AlertTriangle, FolderOpen, HelpCircle, History, Loader2, Plus, Sparkles } from "lucide-react";
import { AppIcon } from "../AppIcon";
import { DEVICE_PROFILES, PROJECT_EDITOR_VERSION, type Diagnostic } from "../../core/model";

interface StartScreenProps {
  restoring: boolean;
  busyMessage: string | null;
  diagnostics: Diagnostic[];
  lastProjectName: string | null;
  onNewProject: () => void;
  onOpenDevice: () => void;
  onRestoreLast: () => void;
  onOpenDemo: () => void;
  onOpenHelp: () => void;
}

const QUICK_STEPS = [
  { title: "加组件", hint: "图片 / 数字 / 进度环" },
  { title: "拖位置", hint: "画布上直接拖" },
  { title: "切样式", hint: "可加多套 + 息屏" },
  { title: "导出", hint: "生成 resource.bin" },
];

export function StartScreen({
  restoring,
  busyMessage,
  diagnostics,
  lastProjectName,
  onNewProject,
  onOpenDevice,
  onRestoreLast,
  onOpenDemo,
  onOpenHelp,
}: StartScreenProps) {
  const busy = Boolean(busyMessage);
  return (
    <main className="start-screen">
      <section className="start-card">
        <header className="start-head">
          <div className="start-mark"><AppIcon size={52} /></div>
          <div className="start-head-text">
            <h1>
              表盘编辑器
              <span className="start-version">v{PROJECT_EDITOR_VERSION}</span>
            </h1>
            <span className="start-eyebrow">小米手表 vela 表盘 · 离线制作</span>
          </div>
          <button type="button" className="start-help-btn" onClick={onOpenHelp} aria-label="使用帮助">
            <HelpCircle size={20} />
          </button>
        </header>

        <p className="start-sub">
          不用电脑、不联网：放图片、加时间数字和进度环，最后导出一个 <code>resource.bin</code> 装到手表。
        </p>

        {busyMessage ? (
          <div className="start-busy" role="status">
            <Loader2 size={16} className="spin" />
            <span>{busyMessage}</span>
          </div>
        ) : null}

        <div className="start-actions">
          <button className="primary-button start-btn start-btn-primary" onClick={onNewProject} disabled={busy || restoring}>
            <Plus size={20} />
            <span className="start-btn-label">新建表盘</span>
            <small>{DEVICE_PROFILES.length} 款机型可选</small>
          </button>

          {lastProjectName ? (
            <button className="secondary-button start-btn start-btn-resume" onClick={onRestoreLast} disabled={busy || restoring}>
              <History size={18} />
              <span className="start-btn-label">继续「{lastProjectName}」</span>
              <small>上次做到一半的表盘</small>
            </button>
          ) : null}

          <div className="start-secondary-row">
            <button className="secondary-button start-btn" onClick={onOpenDevice} disabled={busy || restoring}>
              <FolderOpen size={17} />
              <span>打开已有表盘</span>
            </button>
            <button className="secondary-button start-btn" onClick={onOpenDemo} disabled={busy || restoring}>
              <Sparkles size={17} />
              <span>看看示例</span>
            </button>
          </div>
        </div>

        <ol className="start-steps" aria-label="制作流程">
          {QUICK_STEPS.map((step, index) => (
            <li key={step.title}>
              <span className="start-step-index">{index + 1}</span>
              <strong>{step.title}</strong>
              <small>{step.hint}</small>
            </li>
          ))}
        </ol>

        {diagnostics.length ? (
          <div className="start-diagnostics">
            {diagnostics.map((entry) => (
              <div key={entry.id}>
                <AlertTriangle size={15} />
                <span>{entry.message}</span>
                <code>{entry.location}</code>
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </main>
  );
}
