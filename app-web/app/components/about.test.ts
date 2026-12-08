/**
 * 新增（HoroSmith 2026-12-08，dev.10）：关于页 / 捐赠页。
 *
 * 锁住用户明确要求的内容，避免后续改文案时丢东西：
 *   - 开源协议（GPL-3.0-or-later）；
 *   - 使用的开源仓库（含上游 VelaWatchFaceEditor 与「已修改」标注）；
 *   - 本软件开源仓库地址是**真实地址** + 版本 tag（不再有占位符）；
 *   - 开发者 lssxk；
 *   - 关于页右下角有捐赠按钮；捐赠页标题只写「开源软件，自愿捐赠。」，配占位捐赠码图片。
 */
import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { AboutDialog } from "./dialogs/AboutDialog";
import { DonationDialog } from "./dialogs/DonationDialog";

async function render(element: ReactElement): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(element);
  await new Promise((resolve) => setTimeout(resolve, 40));
  return { container, root };
}

describe("关于页", () => {
  it("说明开源协议、使用的开源仓库、真实仓库地址 + 版本 tag 与开发者 lssxk", async () => {
    const { container, root } = await render(createElement(AboutDialog, {
      open: true,
      onClose: vi.fn(),
      onOpenDonation: vi.fn(),
    }));
    const text = container.textContent ?? "";
    expect(text).toContain("关于");
    expect(text).toContain("开源协议");
    expect(text).toContain("GNU GPL-3.0-or-later");
    expect(text).toContain("使用的开源仓库");
    expect(text).toContain("VelaWatchFaceEditor");
    expect(text).toContain("GPL-3.0");
    expect(text).toContain("已修改");
    expect(text).toContain("MIT");
    expect(text).toContain("本软件开源仓库");
    expect(text).toContain("https://github.com/lssxk/HoroSmith");
    expect(text).toContain("v2.1.1");
    expect(text).not.toContain("<开源仓库地址待填写>");
    expect(text).toContain("开发者：lssxk");
    expect(text).toContain("Copyright (C) 2026 lssxk");
    // 合规修复（dev.14）：应用信息补包名 / versionCode / minSdk（ui-design §6.2）
    expect(text).toContain("包名 com.horosmith.app");
    // 2.1.1 修复版：versionCode 212 → 213（versionName 仍是 2.1.1）
    expect(text).toContain("versionCode 213");
    expect(text).toContain("minSdk 26");
    expect(text).toContain("致谢");
    // 合规修复（dev.14）：第三方版权行必须显示在组件卡片上（MIT/ISC 声明义务）
    expect(text).toContain("Copyright (c) Meta Platforms, Inc. and affiliates.");
    expect(text).toContain("Copyright (C) by Marijn Haverbeke and others");
    // 合规修复（dev.14）：不再随包分发 MiSans，字体只有 Noto Sans（OFL-1.1）
    expect(text).toContain("Noto Sans");
    expect(text).toContain("OFL-1.1");
    expect(text).not.toContain("MiSans 字体知识产权许可协议");
    expect(text).toContain("Copyright 2022 The Noto Project Authors");
    // 合规修复（dev.14）：隐私段必须如实写存储权限
    expect(text).toContain("MANAGE_EXTERNAL_STORAGE");
    root.unmount();
    container.remove();
  });

  it("右下角的捐赠按钮会打开捐赠页", async () => {
    const onOpenDonation = vi.fn();
    const { container, root } = await render(createElement(AboutDialog, {
      open: true,
      onClose: vi.fn(),
      onOpenDonation,
    }));
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((entry) => entry.textContent?.includes("捐赠"));
    expect(button).toBeTruthy();
    expect(button!.closest(".about-actions")).not.toBeNull();
    button!.click();
    expect(onOpenDonation).toHaveBeenCalledTimes(1);
    root.unmount();
    container.remove();
  });
});

describe("许可证全文", () => {
  it("列出随包的 3 份许可证，并能打开可滚动的全文子页", async () => {
    const { container, root } = await render(createElement(AboutDialog, {
      open: true,
      onClose: vi.fn(),
      onOpenDonation: vi.fn(),
    }));
    const openLicenses = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((entry) => entry.textContent?.includes("查看许可证全文"));
    expect(openLicenses).toBeTruthy();
    openLicenses!.click();
    await new Promise((resolve) => setTimeout(resolve, 40));
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>(".about-license-item"));
    expect(items.length).toBe(3);
    const gpl = items.find((entry) => entry.textContent?.includes("GNU GPL-3.0"));
    expect(gpl).toBeTruthy();
    gpl!.click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    const text = container.querySelector(".about-license-text");
    expect(text).not.toBeNull();
    // 测试环境没有可用的 fetch：应给出可读说明并指向随包文件，而不是空白
    expect(text!.textContent).toContain("licenses/GPL-3.0.txt");
    expect(text!.textContent).toContain("GNU GPL-3.0");
    // 合规修复（dev.14）：许可证子页顶部必须有「无担保」声明（ui-design §6.1）
    const intro = container.querySelector(".about-license-intro");
    expect(intro?.textContent).toContain("不提供任何担保");
    root.unmount();
    container.remove();
  });
});

describe("捐赠页", () => {
  it("标题只写「开源软件，自愿捐赠。」，并展示占位捐赠码图片", async () => {
    const { container, root } = await render(createElement(DonationDialog, {
      open: true,
      onClose: vi.fn(),
    }));
    const heading = container.querySelector(".donation-head h2");
    expect(heading?.textContent).toBe("开源软件，自愿捐赠。");
    const sheet = container.querySelector(".donation-sheet");
    expect(sheet?.textContent).toBe("开源软件，自愿捐赠。");
    const image = container.querySelector<HTMLImageElement>(".donation-code img");
    expect(image).not.toBeNull();
    expect(image!.getAttribute("src")).toContain("donation-qr-placeholder.svg");
    root.unmount();
    container.remove();
  });
});
