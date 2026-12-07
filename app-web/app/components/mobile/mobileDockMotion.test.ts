/**
 * 新增测试（HoroSmith 2026-12-06，2.1.0 动效打磨）：
 * 底部导航的「滑动指示块」用 --dock-index 驱动，页面/属性抽屉切换时指示块要跟着走，
 * 且它本身不能吃掉按钮的点击。jsdom 不算布局，这里只锁「索引正确 + 结构齐全」。
 */
import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { MobileDock } from "./MobileDock";

async function render(element: ReactElement): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(element);
  // 不要用固定 40ms 睡眠：机器负载高时 React 19 的并发 commit 可能超过 40ms，
  // 后续 querySelector 会拿到 null（2026-12 实测：全量跑 52 个文件时约 1/4 概率偶发失败）。
  await vi.waitFor(
    () => {
      expect(container.querySelector(".mv-dock")).not.toBeNull();
    },
    { timeout: 2000 },
  );
  return { container, root };
}

const noop = () => undefined;

describe("底部导航指示块（2.1.0）", () => {
  it("渲染指示块，并按当前页签写入 --dock-index", async () => {
    const { container, root } = await render(createElement(MobileDock, {
      tab: "layers",
      onChange: noop,
      propsOpen: false,
      onToggleProps: noop,
      onQuickAdd: noop,
      onExport: noop,
    }));
    const nav = container.querySelector(".mv-dock") as HTMLElement;
    expect(nav).not.toBeNull();
    expect(nav.style.getPropertyValue("--dock-index")).toBe("2");
    const pill = container.querySelector(".mv-dock-pill") as HTMLElement;
    expect(pill).not.toBeNull();
    // 指示块只是装饰层，不能挡住按钮点击
    expect(pill.getAttribute("aria-hidden")).toBe("true");
    root.unmount();
    container.remove();
  });

  it("属性抽屉打开时指示块停在「属性」格（索引 3）", async () => {
    const { container, root } = await render(createElement(MobileDock, {
      tab: "assets",
      onChange: noop,
      propsOpen: true,
      onToggleProps: noop,
      onQuickAdd: noop,
      onExport: noop,
    }));
    const nav = container.querySelector(".mv-dock") as HTMLElement;
    expect(nav.style.getPropertyValue("--dock-index")).toBe("3");
    root.unmount();
    container.remove();
  });

  it("导出按钮仍然独立可点，不受指示块影响", async () => {
    const onExport = vi.fn();
    const { container, root } = await render(createElement(MobileDock, {
      tab: "canvas",
      onChange: noop,
      propsOpen: false,
      onToggleProps: noop,
      onQuickAdd: noop,
      onExport,
    }));
    (container.querySelector(".mv-dock-export") as HTMLButtonElement).click();
    expect(onExport).toHaveBeenCalledTimes(1);
    root.unmount();
    container.remove();
  });
});
