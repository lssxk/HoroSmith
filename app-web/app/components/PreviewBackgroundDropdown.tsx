import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { useEditorStore, type PreviewBackground } from "../store/editorStore";

export interface PreviewBackgroundOption {
  key: PreviewBackground;
  label: string;
}

export const PREVIEW_BG_OPTIONS: PreviewBackgroundOption[] = [
  { key: "light-checker", label: "浅色棋盘格" },
  { key: "dark-checker", label: "深色棋盘格" },
  { key: "black", label: "黑色" },
  { key: "white", label: "白色" },
];

export function PreviewBackgroundDropdown() {
  const previewBackground = useEditorStore((state) => state.previewBackground);
  const setPreviewBackground = useEditorStore((state) => state.setPreviewBackground);
  const [isOpen, setIsOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);

  const currentOption =
    PREVIEW_BG_OPTIONS.find((opt) => opt.key === previewBackground) ?? PREVIEW_BG_OPTIONS[0];

  /**
   * 修复（HoroSmith 2026-12-07，2.1.1，真机反馈）：弹出菜单在「更多」面板底部时
   * 总是向下展开，4 个选项直接超出屏幕（下半截看不见也点不到）。
   * 现在按可用空间自动翻转：下面放不下且上面更宽裕就向上展开，
   * 并把 top 夹在视口内；菜单本体另有 max-height + 滚动兜底（见 styles.css）。
   */
  const updatePosition = () => {
    const button = btnRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const estimatedHeight = 4 * 44 + 12;
    const menuHeight = menuRef.current?.offsetHeight || estimatedHeight;
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUpward = menuHeight > spaceBelow && spaceAbove > spaceBelow;
    const rawTop = openUpward ? rect.top - menuHeight - 6 : rect.bottom + 6;
    const top = Math.round(Math.max(8, Math.min(rawTop, window.innerHeight - menuHeight - 8)));
    const right = Math.max(8, Math.round(window.innerWidth - rect.right));
    setMenuPos((previous) => (
      previous && previous.top === top && previous.right === right ? previous : { top, right }
    ));
  };

  useLayoutEffect(() => {
    if (isOpen) {
      updatePosition();
    }
    // updatePosition 只读 ref，不依赖外部状态；这里在打开瞬间先按估算高度摆一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // 菜单真正挂载后（拿到了真实高度）再校正一次，避免长列表半截出屏。
  useLayoutEffect(() => {
    if (isOpen) {
      updatePosition();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, menuPos?.top]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        (btnRef.current && btnRef.current.contains(target)) ||
        (menuRef.current && menuRef.current.contains(target))
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    const handleScrollOrResize = () => {
      updatePosition();
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [isOpen]);

  return (
    <div className="preview-bg-dropdown-container">
      <button
        ref={btnRef}
        type="button"
        className={`preview-bg-dropdown-btn${isOpen ? " is-open" : ""}`}
        onClick={() => setIsOpen((prev) => !prev)}
        title="切换图片预览底色（不影响主画布）"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
      >
        <span className={`preview-bg-indicator is-${currentOption.key}`} aria-hidden="true" />
        <span className="preview-bg-btn-label">预览背景</span>
        <ChevronDown size={13} className={`preview-bg-chevron${isOpen ? " is-open" : ""}`} />
      </button>

      {isOpen && menuPos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              className="preview-bg-menu"
              role="listbox"
              aria-label="预览底色选择"
              style={{
                position: "fixed",
                top: `${menuPos.top}px`,
                right: `${menuPos.right}px`,
                zIndex: 99999,
              }}
            >
              {PREVIEW_BG_OPTIONS.map((opt) => {
                const isSelected = opt.key === previewBackground;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`preview-bg-option${isSelected ? " is-selected" : ""}`}
                    onClick={() => {
                      setPreviewBackground(opt.key);
                      setIsOpen(false);
                    }}
                  >
                    <span className={`preview-bg-option-swatch is-${opt.key}`} aria-hidden="true" />
                    <span className="preview-bg-option-label">{opt.label}</span>
                    {isSelected ? <Check size={14} className="preview-bg-check" /> : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
