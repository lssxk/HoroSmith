/**
 * 新增文件（HoroSmith 2026-12-05）：手机端「更多」面板。
 * 桌面顶栏/工具栏里的低频入口都收在这里，保证手机上不丢功能。
 *
 * 新增（HoroSmith 2026-12-10，新手改造）：支持分组。
 * 以前 9 个同样的行混在一起，"关闭工程"和"编辑 XML"挨着；
 * 现在按「常用 / 高级 / 危险」分段，新手只用看第一段。
 */
import type { ReactNode } from "react";
import { ChevronRight, X } from "lucide-react";

export interface MoreMenuItem {
  id: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  /** 分组标题：同一组只在第一项前面显示一次。 */
  group?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export interface MobileMoreSheetProps {
  open: boolean;
  title?: string;
  items: MoreMenuItem[];
  onClose: () => void;
  /** 额外控件（例如画布背景选择器），渲染在菜单末尾。 */
  extra?: ReactNode;
}

export function MobileMoreSheet({ open, title = "更多", items, onClose, extra }: MobileMoreSheetProps) {
  if (!open) return null;
  let lastGroup: string | undefined;
  return (
    <div className="mv-sheet-backdrop" role="presentation" onClick={onClose}>
      <section className="mv-sheet mv-sheet-list" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <header className="mv-sheet-head">
          <span className="mv-sheet-grip" aria-hidden="true" />
          <h2>{title}</h2>
          <button type="button" className="mv-icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </header>
        <div className="mv-sheet-body">
          {items.map((item) => {
            const showGroup = Boolean(item.group) && item.group !== lastGroup;
            lastGroup = item.group ?? lastGroup;
            return (
              <div className="mv-menu-block" key={item.id}>
                {showGroup ? <p className="mv-menu-group">{item.group}</p> : null}
                <button
                  type="button"
                  className={`mv-menu-row${item.danger ? " is-danger" : ""}`}
                  disabled={item.disabled}
                  onClick={() => {
                    onClose();
                    item.onClick();
                  }}
                >
                  <span className="mv-menu-icon">{item.icon}</span>
                  <span className="mv-menu-text">
                    <strong>{item.label}</strong>
                    {item.description ? <small>{item.description}</small> : null}
                  </span>
                  <ChevronRight size={16} />
                </button>
              </div>
            );
          })}
          {extra}
        </div>
      </section>
    </div>
  );
}
