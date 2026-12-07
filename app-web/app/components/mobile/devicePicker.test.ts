/**
 * 新增测试（HoroSmith 2026-12-05）：机型选择面板 + 首页不再写死 O62。
 */
import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { DevicePickerSheet } from "./DevicePickerSheet";
import { StartScreen } from "./StartScreen";
import { DEVICE_PROFILES } from "../../core/model";

async function render(element: ReactElement): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(element);
  await new Promise((resolve) => setTimeout(resolve, 40));
  return { container, root };
}

describe("机型选择", () => {
  it("默认只露出已校准机型，展开后能选全部机型", async () => {
    const onPick = vi.fn();
    const { container, root } = await render(createElement(DevicePickerSheet, {
      open: true,
      onClose: () => undefined,
      onPick,
    }));
    // 新手改造（2026-12-10）：默认不把 16 款机型一次铺开。
    expect(container.querySelectorAll(".mv-menu-row").length).toBe(1);
    expect(container.textContent).toContain("已校准");
    const more = [...container.querySelectorAll("button")].find((node) => node.textContent?.includes("其他")) as HTMLButtonElement;
    expect(more).toBeTruthy();
    more.click();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(container.querySelectorAll(".mv-menu-row").length).toBe(DEVICE_PROFILES.length);
    expect(container.textContent).toContain("未在真机验证");
    root.unmount();
    container.remove();
  });

  it("点机型回传对应 device", async () => {
    const onPick = vi.fn();
    const { container, root } = await render(createElement(DevicePickerSheet, {
      open: true,
      onClose: () => undefined,
      onPick,
    }));
    (container.querySelectorAll(".mv-menu-row")[0] as HTMLButtonElement).click();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(DEVICE_PROFILES.some((profile) => profile.id === onPick.mock.calls[0]![0])).toBe(true);
    root.unmount();
    container.remove();
  });

  it("首页新建入口不再写死 O62", async () => {
    const { container, root } = await render(createElement(StartScreen, {
      restoring: false,
      busyMessage: null,
      diagnostics: [],
      lastProjectName: null,
      onNewProject: () => undefined,
      onOpenDevice: () => undefined,
      onRestoreLast: () => undefined,
      onOpenDemo: () => undefined,
      onOpenHelp: () => undefined,
    }));
    expect(container.textContent).toContain("新建表盘");
    expect(container.textContent).toContain("款机型可选");
    expect(container.textContent).not.toContain("O62");
    root.unmount();
    container.remove();
  });
});
