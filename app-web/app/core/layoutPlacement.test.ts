/**
 * 新增（HoroSmith 2026-12-05，dev.2）：按 align 锚点落画布中心、缩放尺寸夹紧。
 * 本文件为新建文件，不含上游代码。
 */

import { describe, expect, it } from "vitest";
import { createBlankProject } from "./model";
import { computeCenterCoordinates, placementForResource, scaledSize } from "./layoutPlacement";

function projectWithImage(width: number, height: number, align?: string) {
  const project = createBlankProject("O62");
  project.assets["art/logo.png"] = {
    path: "art/logo.png", url: "", width, height, blob: new Blob(), imageMetadataLoaded: true,
  };
  project.resources.push({
    id: "logo",
    type: "Image",
    attrs: { name: "logo", src: "art/logo.png", ...(align ? { align } : {}) },
    children: [],
  });
  return { project, resource: project.resources.at(-1)! };
}

describe("layoutPlacement 落点计算", () => {
  it("align=left / 缺省时按左上角居中", () => {
    expect(computeCenterCoordinates({ width: 464, height: 464 }, { width: 100, height: 60 })).toEqual({ x: 182, y: 202 });
  });

  it("align=center 时 x 就是画布中心", () => {
    expect(computeCenterCoordinates({ width: 464, height: 464 }, { width: 100, height: 60, align: "center" })).toEqual({ x: 232, y: 202 });
  });

  it("align=right 时 x 是右边界", () => {
    expect(computeCenterCoordinates({ width: 464, height: 464 }, { width: 100, height: 60, align: "right" })).toEqual({ x: 282, y: 202 });
  });

  it("DataItemText 即使写了 center 也按左上角处理", () => {
    const project = createBlankProject("O62");
    project.resources.push({
      id: "text", type: "DataItemText",
      attrs: { name: "t", align: "center", w: "80", h: "30", fontSize: "20" }, children: [],
    });
    const placement = placementForResource(project, project.resources.at(-1)!);
    expect(placement).toEqual({ x: 192, y: 217, width: 80, height: 30 });
  });

  it("图片资源按自身像素尺寸居中（修复前会偏到右下角）", () => {
    const { project, resource } = projectWithImage(120, 80);
    const placement = placementForResource(project, resource);
    expect(placement).toEqual({ x: 172, y: 192, width: 120, height: 80 });
  });
});

describe("scaledSize 缩放尺寸", () => {
  it("等比缩放并取整", () => {
    expect(scaledSize(100, 50, 0.5)).toEqual({ width: 50, height: 25 });
    expect(scaledSize(101, 51, 0.5)).toEqual({ width: 51, height: 26 });
  });

  it("最小 1px、默认上限 2560", () => {
    expect(scaledSize(2, 2, 0.01)).toEqual({ width: 1, height: 1 });
    expect(scaledSize(2000, 1000, 10)).toEqual({ width: 2560, height: 1280 });
  });

  it("非法输入退回 1:1", () => {
    expect(scaledSize(80, 40, Number.NaN)).toEqual({ width: 80, height: 40 });
    expect(scaledSize(80, 40, 0)).toEqual({ width: 80, height: 40 });
  });
});
