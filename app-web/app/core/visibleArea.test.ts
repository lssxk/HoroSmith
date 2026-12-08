/**
 * 新增测试（HoroSmith 2026-12-07，2.1.1）：壁纸按可视区域裁切。
 * 真机「长按进入编辑闪方形界面」的修复口径：裁到画布尺寸、圆角取设备 cornerRadius，
 * 并且在没有 canvas 的环境里安全跳过（单元测试 / Node 环境不报错）。
 */
import { describe, expect, it } from "vitest";
import { cropToVisibleArea, croppedWallpaperAsset, visibleAreaOf } from "./visibleArea";

function projectLike(device: "O62" | "M67", width: number, height: number) {
  return {
    device,
    canvas: { width, height, radius: Math.min(width, height) / 2 },
  };
}

describe("visibleAreaOf 设备可视区域", () => {
  it("O62 是 464×464 圆屏（圆角半径 = 短边一半）", () => {
    expect(visibleAreaOf(projectLike("O62", 464, 464))).toEqual({ width: 464, height: 464, cornerRadius: 232 });
  });

  it("非圆形屏不会把半径算到超过短边一半", () => {
    // M67 定义 336×480 / cornerRadius 48；半径必须夹在画布内
    expect(visibleAreaOf(projectLike("M67", 336, 480))).toEqual({ width: 336, height: 480, cornerRadius: 48 });
    expect(visibleAreaOf(projectLike("M67", 60, 60))).toEqual({ width: 60, height: 60, cornerRadius: 30 });
  });
});

describe("cropToVisibleArea 安全跳过", () => {
  it("没有 createImageBitmap 时返回 null，不抛错", async () => {
    expect(typeof createImageBitmap).toBe("undefined");
    await expect(cropToVisibleArea(new Blob(["x"]), {
      width: 464, height: 464, cornerRadius: 232,
      sourceX: 0, sourceY: 0, sourceWidth: 464, sourceHeight: 464,
    })).resolves.toBeNull();
  });

  it("croppedWallpaperAsset 在能力不足时也不改素材", async () => {
    const asset = { path: "art/bg.png", blob: new Blob(["x"]), url: "blob:x", width: 464, height: 464 };
    expect(await croppedWallpaperAsset(asset, {
      width: 464, height: 464, cornerRadius: 232,
      sourceX: 0, sourceY: 0, sourceWidth: 464, sourceHeight: 464,
    })).toBeNull();
  });
});
