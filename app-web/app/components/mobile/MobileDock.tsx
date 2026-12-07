/**
 * 新增文件（HoroSmith 2026-12-05）：手机端底部导航。
 * 新增（HoroSmith 2026-12-10，新手改造）：
 *  - 「图层」改叫「元素」：新手不清楚"图层"是什么，但知道"画布上有哪些东西"；
 *  - 「属性」不再在没选中时变灰（那等于一个死按钮）：没有选中时打开项目设置；
 *  - 悬浮按钮从纯图标改成带文字的「添加」，一眼知道是干这个的；
 *  - 图标与标签加大，拇指区更好点。
 * 新增（HoroSmith 2026-12-06，2.1.0 动效打磨）：
 *  - 导航里加一块「滑动指示块」（.mv-dock-pill），当前页用 --dock-index 驱动，
 *    CSS 负责滑动（280ms），切换页面时不再只是文字变色；
 *  - 指示块本身 pointer-events: none，不挡任何按钮的点击。
 */
import type { CSSProperties } from "react";
import { Download, Image, Layers, Plus, SlidersHorizontal, MousePointerSquareDashed } from "lucide-react";

export type MobileTab = "canvas" | "assets" | "layers";

/** 五个格子：素材 / 画布 / 元素 / 属性 / 导出。导出是常驻主操作，不参与「当前页」高亮。 */
const DOCK_INDEX: Record<MobileTab, number> = { assets: 0, canvas: 1, layers: 2 };
const PROPS_INDEX = 3;

export interface MobileDockProps {
  tab: MobileTab;
  onChange: (tab: MobileTab) => void;
  propsOpen: boolean;
  onToggleProps: () => void;
  onQuickAdd: () => void;
  onExport: () => void;
}

export function MobileDock({ tab, onChange, propsOpen, onToggleProps, onQuickAdd, onExport }: MobileDockProps) {
  // 属性面板打开时指示块停在「属性」；否则跟着当前页签走。
  const activeIndex = propsOpen ? PROPS_INDEX : DOCK_INDEX[tab];
  return (
    <>
      <button type="button" className="mv-fab" onClick={onQuickAdd} aria-label="添加组件">
        <Plus size={22} />
        <span>添加</span>
      </button>
      <nav
        className="mv-dock"
        aria-label="编辑器导航"
        style={{ "--dock-index": activeIndex } as CSSProperties}
      >
        <span className="mv-dock-pill" aria-hidden="true" />
        <button type="button" className={tab === "assets" ? "is-active" : ""} aria-current={tab === "assets" ? "page" : undefined} onClick={() => onChange("assets")}>
          <Image size={21} /><span>素材</span>
        </button>
        <button type="button" className={tab === "canvas" ? "is-active" : ""} aria-current={tab === "canvas" ? "page" : undefined} onClick={() => onChange("canvas")}>
          <MousePointerSquareDashed size={21} /><span>画布</span>
        </button>
        <button type="button" className={tab === "layers" ? "is-active" : ""} aria-current={tab === "layers" ? "page" : undefined} onClick={() => onChange("layers")}>
          <Layers size={21} /><span>元素</span>
        </button>
        <button type="button" className={propsOpen ? "is-active" : ""} aria-pressed={propsOpen} onClick={onToggleProps}>
          <SlidersHorizontal size={21} /><span>属性</span>
        </button>
        {/* 导出入口常驻底部：新手不用去顶栏找图标，做完就能看到「导出」。 */}
        <button type="button" className="mv-dock-export" onClick={onExport}>
          <Download size={21} /><span>导出</span>
        </button>
      </nav>
    </>
  );
}
