/**
 * 新增测试（HoroSmith 2026-12-04）：首页可渲染冒烟测试。
 * 目的：保证「没有已存工程」时 App 不因 IDE/桥/虚拟 FS 的初始化而崩。
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("App 启动冒烟", () => {
  it("无已存工程时显示首页（新建 / 打开 / 示例入口）", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    root.render(createElement(App));
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(container.querySelector(".start-card")).not.toBeNull();
    expect(container.textContent).toContain("新建表盘");
    expect(container.textContent).toContain("打开已有表盘");
    expect(container.textContent).toContain("看看示例");
    // 四步流程提示（新手不需要先读文档）
    expect(container.textContent).toContain("加组件");
    root.unmount();
    container.remove();
  });
});
