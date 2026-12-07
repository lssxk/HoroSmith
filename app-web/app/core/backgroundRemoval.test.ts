/**
 * 新增测试（HoroSmith 2026-12-05，dev.5）：抠背景像素算法。
 * jsdom 没有 canvas，这里只用纯 PixelBuffer，验证透明化、连通范围与边缘过渡。
 */
import { describe, expect, it } from "vitest";
import {
  colorDistance,
  estimateBackgroundColor,
  hexToRgb,
  removeBackground,
  rgbToHex,
  samplePixelColor,
  type PixelBuffer,
} from "./backgroundRemoval";

function buffer(width: number, height: number, fill: [number, number, number, number]): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    data[index * 4] = fill[0];
    data[index * 4 + 1] = fill[1];
    data[index * 4 + 2] = fill[2];
    data[index * 4 + 3] = fill[3];
  }
  return { data, width, height };
}

function paintRect(image: PixelBuffer, x: number, y: number, width: number, height: number, color: [number, number, number, number]): void {
  for (let row = y; row < y + height; row += 1) {
    for (let column = x; column < x + width; column += 1) {
      const offset = (row * image.width + column) * 4;
      image.data[offset] = color[0];
      image.data[offset + 1] = color[1];
      image.data[offset + 2] = color[2];
      image.data[offset + 3] = color[3];
    }
  }
}

function alphaAt(image: { data: Uint8ClampedArray; width: number }, x: number, y: number): number {
  return image.data[(y * image.width + x) * 4 + 3]!;
}

describe("抠背景", () => {
  it("只删边缘模式会清掉四边背景，保留主体", () => {
    const image = buffer(20, 20, [255, 255, 255, 255]);
    paintRect(image, 6, 6, 8, 8, [220, 30, 40, 255]);
    const result = removeBackground(image, { mode: "edge", tolerance: 20 });
    expect(alphaAt(result, 0, 0)).toBe(0);
    expect(alphaAt(result, 19, 0)).toBe(0);
    expect(alphaAt(result, 10, 10)).toBe(255);
    expect(result.removedRatio).toBeGreaterThan(0.7);
    expect(rgbToHex(result.backgroundColor)).toBe("#ffffff");
  });

  it("全局同色模式会连主体内部的同色封闭区域一起删掉", () => {
    const image = buffer(20, 20, [255, 255, 255, 255]);
    paintRect(image, 5, 5, 10, 10, [20, 60, 200, 255]);
    paintRect(image, 9, 9, 2, 2, [255, 255, 255, 255]);
    const edge = removeBackground(image, { mode: "edge", tolerance: 20 });
    expect(alphaAt(edge, 9, 9)).toBe(255);
    const global = removeBackground(image, { mode: "global", tolerance: 20 });
    expect(alphaAt(global, 9, 9)).toBe(0);
    expect(alphaAt(global, 6, 6)).toBe(255);
  });

  it("容差 0 时只删和背景色完全相同的像素，抗锯齿边不动", () => {
    const image = buffer(10, 10, [255, 255, 255, 255]);
    paintRect(image, 4, 4, 2, 2, [250, 250, 250, 255]);
    const result = removeBackground(image, { mode: "edge", tolerance: 0 });
    expect(alphaAt(result, 0, 0)).toBe(0);
    expect(alphaAt(result, 4, 4)).toBe(255);
  });

  it("边缘过渡像素会得到半透明 alpha，不产生白边", () => {
    const image = buffer(8, 8, [255, 255, 255, 255]);
    paintRect(image, 3, 3, 2, 2, [200, 200, 200, 255]);
    const result = removeBackground(image, { mode: "edge", tolerance: 40 });
    const alpha = alphaAt(result, 3, 3);
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThan(255);
  });

  it("已经是透明的像素保持透明，且不会被计入去除比例", () => {
    const image = buffer(6, 6, [255, 255, 255, 0]);
    const result = removeBackground(image, { mode: "edge" });
    expect(result.removed).toBe(0);
    expect(result.removedRatio).toBe(0);
  });

  it("从四边众数估计背景色，忽略透明像素", () => {
    const image = buffer(10, 10, [18, 52, 86, 255]);
    paintRect(image, 0, 0, 10, 1, [18, 52, 86, 0]);
    const color = estimateBackgroundColor(image);
    expect(rgbToHex(color)).toBe("#123456");
  });

  it("颜色工具与取色函数可用", () => {
    const image = buffer(2, 2, [10, 20, 30, 255]);
    expect(hexToRgb("#0a141e")).toEqual({ r: 10, g: 20, b: 30 });
    expect(hexToRgb("oops")).toBeNull();
    expect(samplePixelColor(image, 1, 1)).toEqual({ r: 10, g: 20, b: 30 });
    expect(samplePixelColor(image, 5, 5)).toBeNull();
    expect(colorDistance({ r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 0 })).toBe(0);
  });
});
