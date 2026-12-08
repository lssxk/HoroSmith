/**
 * 新增测试（HoroSmith 2026-12-07，2.1.1 修订）：自定义字体映射（纯数据部分）。
 */
import { describe, expect, it } from "vitest";
import {
  activateCustomFont,
  deactivateCustomFont,
  customFontAssets,
  customFontFamilyForResource,
  editorFontOf,
  fontFamilyName,
  isCustomFontAsset,
  readEditorFonts,
  preloadCustomFonts,
  withEditorFont,
} from "./customFonts";
import { createBlankProject, createId, type ProjectAsset } from "./model";

function fontAsset(path: string): ProjectAsset {
  return {
    path,
    blob: new Blob(["x"], { type: "font/ttf" }),
    url: "",
    lastModified: 1,
  };
}

describe("自定义字体文件识别", () => {
  it("只认 ttf / otf", () => {
    expect(isCustomFontAsset({ path: "fonts/a.ttf" })).toBe(true);
    expect(isCustomFontAsset({ path: "fonts/a.OTF" })).toBe(true);
    expect(isCustomFontAsset({ path: "fonts/a.png" })).toBe(false);
  });

  it("按路径排序并可枚举", () => {
    const project = { assets: { "fonts/b.ttf": fontAsset("fonts/b.ttf"), "fonts/a.otf": fontAsset("fonts/a.otf"), "art/c.png": fontAsset("art/c.png") } };
    expect(customFontAssets(project).map((asset) => asset.path)).toEqual(["fonts/a.otf", "fonts/b.ttf"]);
  });
});

describe("editorFonts 映射", () => {
  it("写入 / 读取 / 清除单个文字的字体", () => {
    const project = createBlankProject("O62");
    project.resources = [{ id: createId("resource"), type: "DataItemText", attrs: { name: "标题" }, children: [] }];
    const json = withEditorFont(project, "标题", "fonts/Arial.ttf");
    expect(readEditorFonts({ description: { editorFonts: json } })).toEqual({ "标题": "fonts/Arial.ttf" });
    expect(editorFontOf({ description: { editorFonts: json } }, "标题")).toBe("fonts/Arial.ttf");
    const cleared = withEditorFont({ description: { editorFonts: json } }, "标题", undefined);
    expect(cleared).toBe("");
  });

    it("坏 JSON / 非对象一律当空表，不影响预览", () => {
      expect(readEditorFonts({ description: { editorFonts: "{oops" } })).toEqual({});
      expect(readEditorFonts({ description: { editorFonts: "[1,2]" } })).toEqual({});
      expect(readEditorFonts({ description: {} })).toEqual({});
    });

  it("路径归一化（反斜杠）", () => {
    const json = withEditorFont({ description: {} }, "正文", "fonts\\X.ttf");
    expect(readEditorFonts({ description: { editorFonts: json } })["正文"]).toBe("fonts/X.ttf");
  });

  it("字体族名稳定且区分路径", () => {
    expect(fontFamilyName("fonts/a.ttf")).toBe(fontFamilyName("fonts/a.ttf"));
    expect(fontFamilyName("fonts/a.ttf")).not.toBe(fontFamilyName("fonts/b.ttf"));
    expect(fontFamilyName("fonts/a.ttf")).toMatch(/^HorosmithFont_/);
  });
});

describe("预加载（无浏览器能力时安全跳过）", () => {
  it("preloadCustomFonts 不抛错，也不会给不存在的资源建映射", async () => {
    const project = createBlankProject("O62");
    project.assets = { "fonts/a.ttf": fontAsset("fonts/a.ttf") };
    project.description.editorFonts = JSON.stringify({ "不存在的资源": "fonts/a.ttf" });
    await expect(preloadCustomFonts(project)).resolves.toBeUndefined();
    expect(customFontFamilyForResource("不存在的资源")).toBeUndefined();
  });

      it("activateCustomFont 在没有 FontFace 的环境里返回 null，不崩", async () => {
        expect(await activateCustomFont("标题", fontAsset("fonts/a.ttf"))).toBeNull();
        deactivateCustomFont("标题");
        expect(customFontFamilyForResource("标题")).toBeUndefined();
      });
});
