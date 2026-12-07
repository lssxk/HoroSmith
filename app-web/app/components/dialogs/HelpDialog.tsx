/**
 * 新增（HoroSmith 2026-12-10）：新手帮助。
 *
 * 用户反馈「操作逻辑对新手太复杂」。多数困惑其实不是功能缺失，而是
 * ① 不知道先做什么；② 不知道某个词（属性/图层/编译）对应哪一步。
 * 这里把最短路径写成四步，并解释三个最常被问到的名词。
 * 纯静态内容，离线可读，不依赖任何数据。
 */
import { X } from "lucide-react";

export interface HelpDialogProps {
  open: boolean;
  onClose: () => void;
  /** 可选：直接跳到「添加组件」。 */
  onAddComponent?: () => void;
  /** 可选：直接跳到导出。 */
  onExport?: () => void;
}

const STEPS = [
  {
    title: "添加组件",
    body: "点右下角「＋ 添加」：图片贴图、时间数字、进度环、文字标签都在这里。图片可以直接从手机相册/文件里选。",
  },
  {
    title: "摆位置、调大小",
    body: "在画布上按住拖动；选中后拖四角改大小。想精确改数值就点底部「属性」。",
  },
  {
    title: "切换样式 / 息屏",
    body: "画布上方的标签就是样式（可加多套）；带「息屏」字样的那套是手表息屏时显示的。",
  },
  {
    title: "导出文件",
    body: "点底部「导出」：软件会自动校验、生成 resource.bin，并保存到「文件管理 → 下载 → 制作表盘导出」。",
  },
];

export function HelpDialog({ open, onClose, onAddComponent, onExport }: HelpDialogProps) {
  if (!open) return null;
  return (
    <div className="about-sheet-backdrop" role="presentation" onPointerDown={onClose}>
      <section
        className="about-sheet help-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="使用帮助"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="about-head">
          <span className="mv-sheet-grip" aria-hidden="true" />
          <h2>怎么做一个表盘</h2>
          <button type="button" className="mv-icon-btn" onClick={onClose} aria-label="关闭帮助">
            <X size={18} />
          </button>
        </header>

        <div className="about-body">
          <ol className="help-steps">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <span className="help-step-index">{index + 1}</span>
                <div>
                  <strong>{step.title}</strong>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>

          <section className="about-section">
            <h3>三个容易搞混的词</h3>
            <p><strong>属性</strong>：选中一个元素后，改它的位置、大小、颜色、图片来源的地方。</p>
            <p><strong>元素</strong>：画布上的一个东西（一张图、一个数字、一个进度环）。「元素」页就是它们的列表。</p>
            <p><strong>导出</strong>：把设计变成一个 <code>resource.bin</code> 文件。表盘要在手表/安装工具里装，本软件只负责生成这个文件。</p>
          </section>

          <section className="about-section">
            <h3>做坏了怎么办</h3>
            <p>顶栏有撤销/重做；改动会自动保存，关掉应用再打开可以「继续上次表盘」。</p>
            <p>「更多 → 表盘文件」里能看到工程里的所有图片，也能删除不要的素材。</p>
          </section>
        </div>

        <div className="about-actions help-actions">
          {onAddComponent ? (
            <button type="button" className="mv-primary-btn" onClick={() => { onClose(); onAddComponent(); }}>
              开始添加组件
            </button>
          ) : null}
          {onExport ? (
            <button type="button" className="mv-ghost-btn" onClick={() => { onClose(); onExport(); }}>
              直接去导出
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
