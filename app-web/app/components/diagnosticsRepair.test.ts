/**
 * 新增测试（HoroSmith 2026-12-06，dev.7）：诊断抽屉里的「一键自动修复」。
 * 用户看到的是「项目还有 N 个校验错误」，这里验证按钮存在、点击后错误真的消失。
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import { DiagnosticsDrawer } from "./drawers/DiagnosticsDrawer";
import { useEditorStore } from "../store/editorStore";
import { validateProject } from "../core/validation";

function renderDrawer() {
  const project = useEditorStore.getState().project;
  const diagnostics = validateProject(project);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(createElement(DiagnosticsDrawer, {
    open: true,
    diagnostics,
    project,
    onClose: () => {},
  }));
  return { container, root };
}

async function settle(ms = 120) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe("诊断抽屉的一键修复", () => {
  beforeEach(() => {
    useEditorStore.getState().resetProject("O62");
    // 直接造出 dev.6 及更早版本会留下的空 Translation（dev.7 的创建路径已经会自动补条目，所以不用 addResource）
    useEditorStore.setState((state) => ({
      project: {
        ...state.project,
        resources: [...state.project.resources, { id: "legacy-translation", type: "Translation", attrs: { name: "Translation1" }, children: [] }],
      },
    }));
  });

  it("有错误时显示修复按钮，点击后空 Translation 被补上条目", async () => {
    const { container, root } = renderDrawer();
    await settle();
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>(".diagnostics-repair button"))
      .find((entry) => entry.textContent?.includes("一键自动修复"));
    expect(button).toBeTruthy();
    button!.click();
    await settle();
    const translation = useEditorStore.getState().project.resources.find((entry) => entry.type === "Translation");
    expect(translation?.children.length).toBeGreaterThan(0);
    root.unmount();
    container.remove();
  });
});
