/**
 * 新增测试（HoroSmith 2026-12-05）：手机端外壳冒烟。
 * jsdom 没有 matchMedia，这里直接渲染组件本身，保证 props/图标/点击路径不炸。
 */
import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MobileDock } from "./MobileDock";
import { MobileTopBar } from "./MobileTopBar";
import { QuickAddSheet } from "./QuickAddSheet";
import { MobileAssetLibrary } from "./MobileAssetLibrary";
import { useEditorStore } from "../../store/editorStore";
import { dialogManager } from "../../core/dialog";

async function render(element: ReactElement): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(element);
  // 不用固定 40ms 睡眠：机器负载高时 React 19 的并发 commit 会超过 40ms（2026-12 实测：
  // 全量并行跑 52 个文件时本文件会稳定失败）。改成轮询等待 DOM 出现。
  await vi.waitFor(
    () => {
      // 等重成果真有内容：只等 childElementCount 会撞上「外壳 div 已挂、内容还没填」的中间态
      expect(container.childElementCount).toBeGreaterThan(0);
      expect((container.textContent ?? "").trim().length).toBeGreaterThan(0);
    },
    { timeout: 2000 },
  );
  return { container, root };
}

/**
 * 点一个「按文字匹配」的节点。
 *
 * 为什么不用 `const btn = ...; await sleep; btn.click()`：React 重新渲染会替换 DOM 节点，
 * 抓在手里的旧节点已经脱离文档 —— 点它不会触发任何 handler（2026-12 实测：并行全量跑时本文件
 * 会因此在「数字时间」用例上稳定失败，页面停在类型列表）。所以先轮询等它出现，再在**同一个同步片段**
 * 里重新查询并点击（中间没有 await，React 插不进来）。
 */
async function clickByText(container: HTMLElement, selector: string, text: string): Promise<void> {
  await vi.waitFor(
    () => {
      expect([...container.querySelectorAll(selector)].some((node) => node.textContent?.includes(text))).toBe(true);
    },
    { timeout: 2000 },
  );
  const node = [...container.querySelectorAll(selector)].find((item) => item.textContent?.includes(text));
  if (!node) throw new Error(`点击失败：${selector} 里找不到含「${text}」的节点`);
  (node as HTMLElement).click();
}

describe("手机端组件冒烟", () => {
  beforeEach(() => useEditorStore.getState().resetProject("O62"));

  it("底部导航渲染入口（含导出）并可切换", async () => {
    const onChange = vi.fn();
    const onExport = vi.fn();
    const { container, root } = await render(createElement(MobileDock, {
      tab: "canvas",
      onChange,
      propsOpen: false,
      onToggleProps: () => undefined,
      onQuickAdd: () => undefined,
      onExport,
    }));
    expect(container.textContent).toContain("素材");
    expect(container.textContent).toContain("导出");
    expect(container.textContent).toContain("元素");
    expect(container.textContent).toContain("属性");
    expect(container.textContent).toContain("添加");
    (container.querySelectorAll(".mv-dock button")[0] as HTMLButtonElement).click();
    expect(onChange).toHaveBeenCalledWith("assets");
    (container.querySelector(".mv-dock-export") as HTMLButtonElement).click();
    expect(onExport).toHaveBeenCalledTimes(1);
    root.unmount();
    container.remove();
  });

  it("顶栏显示工程名、保存状态与撤销重做", async () => {
    const { container, root } = await render(createElement(MobileTopBar, {
      projectName: "我的表盘",
      deviceLabel: "O62",
      dirty: true,
      saving: false,
      canUndo: false,
      canRedo: false,
      onOpenProject: () => undefined,
      onBack: () => undefined,
      onUndo: () => undefined,
      onRedo: () => undefined,
      onSave: () => undefined,
      onMore: () => undefined,
    }));
    expect(container.textContent).toContain("我的表盘");
    expect(container.querySelector(".mv-topbar")).not.toBeNull();
    // 保存状态直接写在表盘名下面，新手不用理解小红点
    expect(container.textContent).toContain("未保存");
    root.unmount();
    container.remove();
  });

  it("添加组件面板点「文字」直接建资源并落画布", async () => {
    const onClose = vi.fn();
    const onCreated = vi.fn();
    const { container, root } = await render(createElement(QuickAddSheet, {
      open: true,
      projectDirectory: null,
      onClose,
      onCreated,
      onOpenFullList: () => undefined,
    }));
    expect(container.textContent).toContain("添加组件");
    await clickByText(container, ".mv-type-card", "文字");
    await vi.waitFor(
      () => {
        expect(
          useEditorStore.getState().project.resources.some((resource) => resource.type === "DataItemText"),
        ).toBe(true);
      },
      { timeout: 2000 },
    );
    const state = useEditorStore.getState();
    expect(state.project.resources.some((resource) => resource.type === "DataItemText")).toBe(true);
    expect(state.project.themes[0]!.layouts.length).toBe(1);
    expect(onCreated).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    root.unmount();
    container.remove();
  });

  it("点「数字时间」先问是小时/分钟/秒（真机反馈：以前只能加小时）", async () => {
    const { container, root } = await render(createElement(QuickAddSheet, {
      open: true,
      projectDirectory: null,
      onClose: () => undefined,
      onCreated: () => undefined,
      onOpenFullList: () => undefined,
    }));
    await clickByText(container, ".mv-type-card", "数字时间");
    await vi.waitFor(
      () => {
        expect(container.textContent).toContain("显示哪一项时间");
      },
      { timeout: 2000 },
    );

    expect(container.textContent).toContain("显示哪一项时间");
    const labels = [...container.querySelectorAll(".mv-type-card strong")].map((node) => node.textContent);
    expect(labels).toEqual(["小时", "分钟", "秒"]);

    // 返回上一页回到类型列表，功能没被删掉
    await clickByText(container, "button", "返回上一页");
    await vi.waitFor(
      () => {
        expect(container.textContent).toContain("添加组件");
      },
      { timeout: 2000 },
    );
    expect(container.textContent).toContain("添加组件");
    root.unmount();
    container.remove();
  });

  it("点面板上方空白处会收起，点面板内部不会（不穿透到后面的控件）", async () => {
    const onClose = vi.fn();
    const { container, root } = await render(createElement(QuickAddSheet, {
      open: true,
      projectDirectory: null,
      onClose,
      onCreated: () => undefined,
      onOpenFullList: () => undefined,
    }));
    const sheet = container.querySelector(".mv-sheet") as HTMLElement;
    expect(sheet).toBeTruthy();
    // 面板内部（标题栏空白）点一下：不能关闭
    sheet.click();
    expect(onClose).not.toHaveBeenCalled();
    // 上方空白遮罩点一下：关闭一次
    (container.querySelector(".mv-sheet-backdrop") as HTMLElement).click();
    expect(onClose).toHaveBeenCalledTimes(1);
    root.unmount();
    container.remove();
  });

  it("点「数字时间」的小时后弹出属性菜单：默认不自动配素材、可开开关选颜色", async () => {
    const { container, root } = await render(createElement(QuickAddSheet, {
      open: true,
      projectDirectory: null,
      onClose: () => undefined,
      onCreated: () => undefined,
      onOpenFullList: () => undefined,
    }));
    await clickByText(container, ".mv-type-card", "数字时间");
    await clickByText(container, ".mv-type-card", "小时");
    await vi.waitFor(
      () => {
        expect(container.textContent).toContain("时间数字的属性");
      },
      { timeout: 2000 },
    );
    expect(container.textContent).toContain("自动配数字图");
    // 默认关：真机反馈「不想被自动铺一套数字图」
    expect(container.textContent).toContain("不生成素材");
    expect(container.querySelector(".mv-option-color-row")).toBeNull();

    // 打开开关后出现颜色选择
    (container.querySelector(".mv-option-toggle") as HTMLButtonElement).click();
    await vi.waitFor(
      () => {
        expect(container.querySelector(".mv-option-color-row")).not.toBeNull();
      },
      { timeout: 2000 },
    );
    expect(container.textContent).toContain("数字颜色");

    // 关掉开关再添加：只建组件、不生成图集（等状态真的提交完再点添加）
    (container.querySelector(".mv-option-toggle") as HTMLButtonElement).click();
    await vi.waitFor(
      () => {
        expect(container.querySelector(".mv-option-color-row")).toBeNull();
      },
      { timeout: 2000 },
    );
    (container.querySelector(".mv-primary-btn") as HTMLButtonElement).click();
    await vi.waitFor(
      () => {
        expect(
          useEditorStore.getState().project.resources.some((resource) => resource.type === "DataItemImageNumber"),
        ).toBe(true);
      },
      { timeout: 2000 },
    );
    const state = useEditorStore.getState();
    expect(state.project.resources.some((resource) => resource.type === "ImageArray")).toBe(false);
    const number = state.project.resources.find((resource) => resource.type === "DataItemImageNumber");
    expect(number?.attrs.source).toBe("timeHour");
    expect(number?.attrs.ref).toBeUndefined();
    root.unmount();
    container.remove();
  });

  it("添加页新增「日期」「指针」二级列表（星期 / 年 / 月 / 日、时针 / 分针 / 秒针）", async () => {
    const { container, root } = await render(createElement(QuickAddSheet, {
      open: true,
      projectDirectory: null,
      onClose: () => undefined,
      onCreated: () => undefined,
      onOpenFullList: () => undefined,
    }));
    expect(container.textContent).toContain("日期");
    expect(container.textContent).toContain("指针");

    await clickByText(container, ".mv-type-card", "日期");
    await vi.waitFor(() => expect(container.textContent).toContain("添加日期组件"), { timeout: 2000 });
    const dateLabels = [...container.querySelectorAll(".mv-type-card strong")].map((node) => node.textContent);
    expect(dateLabels).toEqual(["星期", "年", "月", "日"]);

    await clickByText(container, "button", "返回上一页");
    await clickByText(container, ".mv-type-card", "指针");
    await vi.waitFor(() => expect(container.textContent).toContain("添加指针组件"), { timeout: 2000 });
    const pointerLabels = [...container.querySelectorAll(".mv-type-card strong")].map((node) => node.textContent);
    expect(pointerLabels).toEqual(["时针", "分针", "秒针"]);
    root.unmount();
    container.remove();
  });

  it("点日期里的「星期」建出带 dateWeekStringShortCN 数据源的文字组件", async () => {
    const { container, root } = await render(createElement(QuickAddSheet, {
      open: true,
      projectDirectory: null,
      onClose: () => undefined,
      onCreated: () => undefined,
      onOpenFullList: () => undefined,
    }));
    await clickByText(container, ".mv-type-card", "日期");
    await clickByText(container, ".mv-type-card", "星期");
    await vi.waitFor(
      () => {
        expect(
          useEditorStore.getState().project.resources.some((resource) => resource.type === "DataItemText"),
        ).toBe(true);
      },
      { timeout: 2000 },
    );
    const text = useEditorStore.getState().project.resources.find((resource) => resource.type === "DataItemText");
    expect(text?.children[0]?.attrs.source).toBe("dateWeekStringShortCN");
    root.unmount();
    container.remove();
  });

  it("素材页：单击打开属性、长按删除；不再直接放到画布", async () => {
    useEditorStore.getState().addAsset({
      path: "art/logo.png",
      blob: new Blob(["x"], { type: "image/png" }),
      url: "blob:logo",
    });
    const onOpenAsset = vi.fn();
    const { container, root } = await render(createElement(MobileAssetLibrary, {
      projectDirectory: null,
      onOpenAsset,
    }));
    expect(container.textContent).toContain("点一下打开属性；长按删除");
    const tile = container.querySelector(".mv-asset-tile") as HTMLButtonElement;
    expect(tile).toBeTruthy();

    // 单击：打开属性页，不建资源
    tile.click();
    expect(onOpenAsset).toHaveBeenCalledWith("art/logo.png");
    expect(useEditorStore.getState().project.resources.some((resource) => resource.type === "Image")).toBe(false);

    // 长按：弹删除确认（长按只监听 pointerdown，计时器到点后进入删除流程）
    const confirm = vi.spyOn(dialogManager, "confirm").mockResolvedValue(false);
    vi.useFakeTimers();
    tile.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }));
    await vi.advanceTimersByTimeAsync(600);
    vi.useRealTimers();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled(), { timeout: 2000 });
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({ title: "删除素材" });
    confirm.mockRestore();
    root.unmount();
    container.remove();
  });

  it("素材页空态提示导入", async () => {
    const { container, root } = await render(createElement(MobileAssetLibrary, {
      projectDirectory: null,
      onOpenAsset: () => undefined,
    }));
    expect(container.textContent).toContain("从手机导入图片");
    expect(container.textContent).toContain("还没有素材");
    root.unmount();
    container.remove();
  });
});
