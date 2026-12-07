/**
 * 新增（HoroSmith 2026-12-09，2.0.0-dev.12）：预览兜底的回归用例。
 * 纯色 PNG 必须能被打包器自己的 PNG 解码器解开 —— 否则兜底等于没做。
 */
import { describe, expect, it } from "vitest";
import { parseCssColor, solidColorPng } from "./previewFallback";
import { decodePng } from "./compiler/png";

describe("预览块兜底（纯色 PNG）", () => {
  it("颜色解析：#rrggbb / #rgb / 非法值", () => {
    expect(parseCssColor("#123456")).toEqual([0x12, 0x34, 0x56]);
    expect(parseCssColor("#abc")).toEqual([0xaa, 0xbb, 0xcc]);
    expect(parseCssColor("not-a-color")).toEqual([0, 0, 0]);
    expect(parseCssColor(undefined)).toEqual([0, 0, 0]);
  });

  it("生成的 PNG 能被打包器解码，像素就是指定颜色", async () => {
    const blob = await solidColorPng(8, 4, "#224466");
    const decoded = await decodePng(blob, "兜底预览");
    expect(decoded.width).toBe(8);
    expect(decoded.height).toBe(4);
    expect(Array.from(decoded.rgba.subarray(0, 4))).toEqual([0x22, 0x44, 0x66, 255]);
  });

  it("326×326 兜底预览（与真实样本同尺寸）能解码", async () => {
    const blob = await solidColorPng(326, 326, "#000000");
    const decoded = await decodePng(blob, "兜底预览");
    expect(decoded.width).toBe(326);
    expect(decoded.height).toBe(326);
    expect(decoded.rgba.length).toBe(326 * 326 * 4);
  });
});
