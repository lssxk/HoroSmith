/**
 * 新增测试（HoroSmith 2026-12-05，dev.5）：文字样式面板 / 所需素材卡片的冒烟。
 * 只验证渲染与关键按钮存在，不触发真实文件选择。
 */
import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TextStylePanel } from "./TextStylePanel";
import { ComponentAssetsCard } from "./ComponentAssetsCard";
import { useEditorStore } from "../store/editorStore";
import type { ResourceType } from "../core/model";

async function render(element: ReactElement): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(element);
  await new Promise((resolve) => setTimeout(resolve, 40));
  return { container, root };
}

function createResource(type: ResourceType) {
  const id = useEditorStore.getState().addResource(type);
  return useEditorStore.getState().project.resources.find((entry) => entry.id === id)!;
}

describe("dev.5 新面板", () => {
  beforeEach(() => useEditorStore.getState().resetProject("O62"));

  it("文字样式面板展示字号/字体/颜色，并能改字号", async () => {
    const resource = createResource("DataItemText");
    const onChange = vi.fn();
    const { container, root } = await render(createElement(TextStylePanel, { resource, onChange }));
    expect(container.textContent).toContain("文字样式");
    expect(container.textContent).toContain("文字内容");
    expect(container.textContent).toContain("字重");
    expect(container.textContent).toContain("文字颜色");
    const sizeChip = Array.from(container.querySelectorAll<HTMLButtonElement>(".ts-chip")).find((button) => button.textContent === "32");
    expect(sizeChip).toBeTruthy();
    sizeChip!.click();
    expect(onChange).toHaveBeenCalledWith("fontSize", "32");
    root.unmount();
    container.remove();
  });

  it("进度环缺图时提示缺图片，并提供自动生成按钮", async () => {
    const resource = createResource("DataItemArcProgressBar");
    const { container, root } = await render(createElement(ComponentAssetsCard, {
      resource,
      projectDirectory: null,
    }));
    expect(container.textContent).toContain("所需素材");
    expect(container.textContent).toContain("缺图片");
    expect(container.textContent).toContain("自动生成默认进度素材");
    expect(container.textContent).toContain("从手机选一张");
    root.unmount();
    container.remove();
  });

  it("数字图片组件提供图集导入入口", async () => {
    const resource = createResource("DataItemImageNumber");
    const { container, root } = await render(createElement(ComponentAssetsCard, {
      resource,
      projectDirectory: null,
    }));
    expect(container.textContent).toContain("所需图集");
    expect(container.textContent).toContain("从手机选图集（可多选）");
    root.unmount();
    container.remove();
  });

  it("指针组件缺图时给出建议并支持生成默认指针", async () => {
    const resource = createResource("DataItemPointer");
    const { container, root } = await render(createElement(ComponentAssetsCard, {
      resource,
      projectDirectory: null,
    }));
    expect(container.textContent).toContain("自动生成默认指针素材");
    expect(container.textContent).toContain("指针");
    root.unmount();
    container.remove();
  });
});
