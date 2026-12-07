/**
 * 新增（HoroSmith 2026-12-05，dev.2）：手机端落点 / 一步添加 / 缩放提交可撤销。
 * 本文件为新建文件，不含上游代码。
 */

import { beforeEach, describe, expect, it } from "vitest";
import { createBlankProject } from "../core/model";
import { useEditorStore } from "./editorStore";

function loadWithImage(width = 120, height = 80) {
  const project = createBlankProject("O62");
  project.assets["art/logo.png"] = {
    path: "art/logo.png", url: "blob:logo", width, height, blob: new Blob(["png"]), imageMetadataLoaded: true,
  };
  useEditorStore.getState().loadProject(project, [], true);
}

describe("添加组件的落点与缩放提交", () => {
  beforeEach(() => useEditorStore.getState().resetProject("O62"));

  it("addLayout 按资源尺寸把元素放到画布中心", () => {
    loadWithImage(120, 80);
    const resourceId = useEditorStore.getState().addResource("Image", { src: "art/logo.png" });
    useEditorStore.getState().addLayout(resourceId);
    const layout = useEditorStore.getState().project.themes[0]!.layouts.at(-1)!;
    expect(layout.attrs).toEqual({ ref: "@Image1", x: "172", y: "192" });
  });

  it("addResourceToCanvas 一步建资源 + 落点 + 选中布局", () => {
    loadWithImage(100, 50);
    const resourceId = useEditorStore.getState().addResourceToCanvas("Image", { src: "art/logo.png" });
    const state = useEditorStore.getState();
    expect(state.project.resources.some((resource) => resource.id === resourceId)).toBe(true);
    const layout = state.project.themes[0]!.layouts.at(-1)!;
    expect(layout.attrs).toEqual({ ref: "@Image1", x: "182", y: "207" });
    expect(state.selection).toEqual({ kind: "layout", themeId: state.project.themes[0]!.id, layoutId: layout.id });
  });

  it("文字组件按 w/h 居中（忽略 align=center）", () => {
    const resourceId = useEditorStore.getState().addResourceToCanvas("DataItemText", { align: "center", w: "80", h: "30" });
    const layout = useEditorStore.getState().project.themes[0]!.layouts.at(-1)!;
    expect(useEditorStore.getState().project.resources.some((resource) => resource.id === resourceId)).toBe(true);
    expect(layout.attrs.x).toBe("192");
    expect(layout.attrs.y).toBe("217");
  });

  it("applyScaledResource 换素材后可撤销回原分辨率", () => {
    loadWithImage(120, 80);
    const resourceId = useEditorStore.getState().addResourceToCanvas("Image", { src: "art/logo.png" });
    const project = useEditorStore.getState().project;
    useEditorStore.getState().applyScaledResource(
      resourceId,
      {},
      { "art/logo.png": { ...project.assets["art/logo.png"]!, width: 60, height: 40, blob: new Blob(["small"]) } },
    );
    expect(useEditorStore.getState().project.assets["art/logo.png"]!.width).toBe(60);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project.assets["art/logo.png"]!.width).toBe(120);
  });
});
