/**
 * 新增测试（HoroSmith 2026-12-10）：新手帮助面板。
 * 目的：保证四步说明与两个快捷入口存在，且点「开始添加组件」会关面板并触发回调。
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { HelpDialog } from "./HelpDialog";

async function render(element: ReturnType<typeof createElement>): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(element);
  await new Promise((resolve) => setTimeout(resolve, 30));
  return { container, root };
}

describe("新手帮助", () => {
  it("列出四步流程与名词解释", async () => {
    const { container, root } = await render(createElement(HelpDialog, { open: true, onClose: () => undefined }));
    expect(container.textContent).toContain("怎么做一个表盘");
    expect(container.textContent).toContain("添加组件");
    expect(container.textContent).toContain("导出文件");
    expect(container.textContent).toContain("属性");
    expect(container.querySelectorAll(".help-steps li").length).toBe(4);
    root.unmount();
    container.remove();
  });

  it("「开始添加组件」会关面板并触发回调", async () => {
    const onClose = vi.fn();
    const onAddComponent = vi.fn();
    const { container, root } = await render(createElement(HelpDialog, { open: true, onClose, onAddComponent }));
    const button = container.querySelector(".mv-primary-btn") as HTMLButtonElement;
    button.click();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAddComponent).toHaveBeenCalledTimes(1);
    root.unmount();
    container.remove();
  });

  it("open=false 时不渲染任何东西", async () => {
    const { container, root } = await render(createElement(HelpDialog, { open: false, onClose: () => undefined }));
    expect(container.innerHTML).toBe("");
    root.unmount();
    container.remove();
  });
});
