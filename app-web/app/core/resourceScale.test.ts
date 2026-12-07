/**
 * 新增（HoroSmith 2026-12-05，dev.2）：缩放规划（图片重采样 / 文字字号 / 共享素材统计）6 条。
 * 本文件为新建文件，不含上游代码。
 */

import { describe, expect, it } from "vitest";
import { createBlankProject } from "./model";
import { collectResourceImagePaths, countAssetUsage, planResourceScale, sharedAssets } from "./resourceScale";

function projectWithAssets() {
  const project = createBlankProject("O62");
  project.assets["art/bg.png"] = {
    path: "art/bg.png", url: "", width: 200, height: 100, blob: new Blob(), imageMetadataLoaded: true,
  };
  project.assets["art/logo.png"] = {
    path: "art/logo.png", url: "", width: 40, height: 20, blob: new Blob(), imageMetadataLoaded: true,
  };
  project.resources.push(
    { id: "bg", type: "Image", attrs: { name: "bg", src: "art/bg.png" }, children: [] },
    { id: "logo", type: "Image", attrs: { name: "logo", src: "art/logo.png" }, children: [] },
    { id: "array", type: "ImageArray", attrs: { name: "digits" }, children: [
      { id: "f0", attrs: { src: "art/logo.png" } },
      { id: "f1", attrs: { src: "art/logo.png" } },
    ] },
    { id: "num", type: "DataItemImageNumber", attrs: { name: "num", ref: "@digits", totalDigits: "2" }, children: [] },
    { id: "text", type: "DataItemText", attrs: { name: "text", w: "80", h: "30", fontSize: "20" }, children: [] },
  );
  return project;
}

describe("resourceScale 缩放规划", () => {
  it("图片按比例得到目标像素，并标记共享素材", () => {
    const project = projectWithAssets();
    const plan = planResourceScale(project, project.resources.find((r) => r.id === "logo")!, 0.5);
    expect(plan.kind).toBe("image");
    expect(plan.current).toEqual({ width: 40, height: 20 });
    expect(plan.target).toEqual({ width: 20, height: 10 });
    expect(plan.assets).toEqual([{ path: "art/logo.png", width: 20, height: 10, usage: 3 }]);
    expect(sharedAssets(plan).map((asset) => asset.path)).toEqual(["art/logo.png"]);
  });

  it("文字组件缩放改写字号与宽高，不动素材", () => {
    const project = projectWithAssets();
    const plan = planResourceScale(project, project.resources.find((r) => r.id === "text")!, 1.5);
    expect(plan.kind).toBe("text");
    expect(plan.attrs).toEqual({ fontSize: "30", w: "120", h: "45" });
    expect(plan.assets).toEqual([]);
  });

  it("数字图集沿引用链收集到帧素材", () => {
    const project = projectWithAssets();
    expect(new Set(collectResourceImagePaths(project, "num"))).toEqual(new Set(["art/logo.png"]));
  });

  it("没有图片的组件返回 unsupported 而不是静默失败", () => {
    const project = createBlankProject("O62");
    project.resources.push({ id: "slot", type: "Slot", attrs: { name: "slot", type: "widget" }, children: [] });
    const plan = planResourceScale(project, project.resources.at(-1)!, 0.5);
    expect(plan.kind).toBe("unsupported");
    expect(plan.unsupportedReason).toContain("没有可缩放的图片素材");
  });

  it("素材引用计数覆盖子项与资源", () => {
    const project = projectWithAssets();
    expect(countAssetUsage(project).get("art/logo.png")).toBe(3);
    expect(countAssetUsage(project).get("art/bg.png")).toBe(1);
  });

  it("指定目标尺寸时按目标反推比例", () => {
    const project = projectWithAssets();
    const plan = planResourceScale(project, project.resources.find((r) => r.id === "bg")!, 1, { target: { width: 50, height: 25 } });
    expect(plan.assets[0]).toEqual({ path: "art/bg.png", width: 50, height: 25, usage: 1 });
    expect(plan.target).toEqual({ width: 50, height: 25 });
  });
});
