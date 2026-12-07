/**
 * 新增测试（HoroSmith 2026-12-06，dev.7）：新建资源不要再给自己埋校验错误。
 * 对应用户导出时被拦住的 12 条错误：supportRecolor="false" 被当成设备不支持、
 * Translation 被塞进 Layout、Translation/Slot 建空壳。
 */
import { beforeEach, describe, expect, it } from "vitest";
import { validateProject } from "../core/validation";
import { useEditorStore } from "./editorStore";

function errorCodes(): string[] {
  return validateProject(useEditorStore.getState().project)
    .filter((entry) => entry.severity === "error")
    .map((entry) => entry.code);
}

describe("新建资源不再产生校验错误", () => {
  beforeEach(() => useEditorStore.getState().resetProject("O62"));

  it("O62 上新建指针不会写入设备不支持的 supportRecolor", () => {
    const id = useEditorStore.getState().addResourceToCanvas("DataItemPointer");
    const pointer = useEditorStore.getState().project.resources.find((entry) => entry.id === id);
    expect(pointer?.attrs.supportRecolor).toBeUndefined();
    expect(errorCodes()).not.toContain("unsupported-device-attribute");
  });

  it("Translation 不进画布，且自带一条默认翻译", () => {
    const id = useEditorStore.getState().addResourceToCanvas("Translation");
    const state = useEditorStore.getState();
    const translation = state.project.resources.find((entry) => entry.id === id);
    expect(translation?.children).toHaveLength(1);
    expect(translation?.children[0].attrs).toMatchObject({ language: "zh_CN" });
    expect(state.project.themes[0]!.layouts.some((layout) => layout.attrs.ref === `@${translation?.attrs.name}`)).toBe(false);
    expect(state.selection).toEqual({ kind: "resource", resourceId: id });
    expect(errorCodes()).not.toContain("wrong-reference-type");
    expect(errorCodes()).not.toContain("empty-translation");
  });

  it("Slot 连带创建一个可引用的微件", () => {
    const id = useEditorStore.getState().addResourceToCanvas("Slot");
    const state = useEditorStore.getState();
    const slot = state.project.resources.find((entry) => entry.id === id)!;
    const widget = state.project.resources.find((entry) => entry.type === "Widget");
    expect(widget).toBeTruthy();
    expect(slot.children).toHaveLength(1);
    expect(slot.children[0].attrs.ref).toBe(`@${widget?.attrs.name}`);
    expect(errorCodes()).not.toContain("empty-widget-slot");
  });
});
