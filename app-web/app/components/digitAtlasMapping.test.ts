/**
 * 新增测试（HoroSmith 2026-12-09，dev.11）：帧序面板把图片匹配成数字。
 * 覆盖用户报的「数字图集选完之后怎么把图片匹配为相应数字」。
 */
import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import { DigitAtlasMapping } from "./DigitAtlasMapping";
import { useEditorStore } from "../store/editorStore";
import type { ProjectAsset, WatchfaceResource } from "../core/model";

async function render(element: ReactElement): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(element);
  await new Promise((resolve) => setTimeout(resolve, 40));
  return { container, root };
}

function fakeAsset(path: string): ProjectAsset {
  return { path, blob: new Blob([], { type: "image/png" }), url: `blob:${path}`, width: 20, height: 26 };
}

function byText(container: HTMLElement, text: string): HTMLButtonElement {
  return [...container.querySelectorAll("button")].find((node) => node.textContent?.includes(text)) as HTMLButtonElement;
}

describe("数字图集帧序面板", () => {
  beforeEach(() => useEditorStore.getState().resetProject("O62"));

  it("按文件名匹配后应用，图集子项重排成 0..9", async () => {
    const shuffled = ["7", "3", "0", "9", "1", "8", "2", "6", "4", "5"].map((digit) => `${digit}.png`);
    const assets: Record<string, ProjectAsset> = {};
    for (const path of shuffled) assets[path] = fakeAsset(path);
    const state = useEditorStore.getState();
    state.replaceAssetLibrary({ ...state.project.assets, ...assets }, []);
    const arrayId = useEditorStore.getState().addResourceWithChildren(
      "ImageArray",
      { name: "数字图集" },
      shuffled.map((src) => ({ src })),
    );
    const numberId = useEditorStore.getState().addResource("DataItemImageNumber", { ref: "@数字图集" });
    const project = useEditorStore.getState().project;
    const array = project.resources.find((entry) => entry.id === arrayId) as WatchfaceResource;
    const number = project.resources.find((entry) => entry.id === numberId) as WatchfaceResource;

    const { container, root } = await render(createElement(DigitAtlasMapping, { resource: number, array }));
    expect(container.textContent).toContain("帧序（哪张图 = 哪个数字）");
    expect(container.textContent).toContain("负号");
    expect(container.textContent).toContain("小数点");

    // 草稿还没应用：工程里的顺序仍是乱序
    byText(container, "按文件名匹配").click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.textContent).toContain("已按文件名匹配好");

    byText(container, "应用帧序").click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const updated = useEditorStore.getState().project.resources.find((entry) => entry.id === arrayId) as WatchfaceResource;
    expect(updated.children.map((child) => child.attrs.src)).toEqual([
      "0.png", "1.png", "2.png", "3.png", "4.png", "5.png", "6.png", "7.png", "8.png", "9.png",
    ]);

    root.unmount();
    container.remove();
  });

  it("缺帧时应用按钮不可用，并提示会错位", async () => {
    const paths = ["0.png", "1.png"];
    const assets: Record<string, ProjectAsset> = {};
    for (const path of paths) assets[path] = fakeAsset(path);
    const state = useEditorStore.getState();
    state.replaceAssetLibrary({ ...state.project.assets, ...assets }, []);
    const arrayId = useEditorStore.getState().addResourceWithChildren(
      "ImageArray",
      { name: "半成品图集" },
      paths.map((src) => ({ src })),
    );
    const numberId = useEditorStore.getState().addResource("DataItemImageNumber", { ref: "@半成品图集" });
    const project = useEditorStore.getState().project;
    const array = project.resources.find((entry) => entry.id === arrayId) as WatchfaceResource;
    const number = project.resources.find((entry) => entry.id === numberId) as WatchfaceResource;

    const { container, root } = await render(createElement(DigitAtlasMapping, { resource: number, array }));
    expect(container.textContent).toContain("补完再应用");
    expect(byText(container, "应用帧序").disabled).toBe(true);
    root.unmount();
    container.remove();
  });
});
