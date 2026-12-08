/**
 * 新增测试（HoroSmith 2026-12-07，2.1.1 修订）：视频 → 帧动画图集的规划与裁切。
 *
 * 重点是「不要把看不见的画面打进 bin」：
 *  - 3 秒内才允许；
 *  - 源画面按画布宽高比居中裁切；
 *  - 帧数 × 每帧像素必须落在体积预算内。
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ATLAS_RAW_BUDGET,
  MAX_VIDEO_SECONDS,
  cropRectFor,
  planVideoAtlas,
} from "./videoAtlas";

describe("planVideoAtlas 规划", () => {
  it("3 秒视频按 24fps 得到 73 帧，并且体积落在预算内", () => {
    const result = planVideoAtlas({ durationSeconds: 3, fps: 24, canvasWidth: 464, canvasHeight: 464 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.fps).toBe(24);
    expect(result.plan.frameCount).toBe(73);
    expect(result.plan.frameTimes).toHaveLength(73);
    expect(result.plan.frameTimes[0]).toBe(0);
    expect(result.plan.frameTimes.at(-1)).toBe(3);
    expect(result.plan.estimatedRawBytes).toBeLessThanOrEqual(DEFAULT_ATLAS_RAW_BUDGET);
    expect(result.plan.output.width).toBeLessThanOrEqual(464);
    expect(result.plan.output.height).toBeLessThanOrEqual(464);
  });

  it("超过 3 秒直接报错（不偷偷截断）", () => {
    const result = planVideoAtlas({ durationSeconds: 3.6, fps: 24, canvasWidth: 464, canvasHeight: 464 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain(`${MAX_VIDEO_SECONDS} 秒上限`);
  });

  it("时长容差内的 3.1 秒允许（容器时长常多几十毫秒）", () => {
    const result = planVideoAtlas({ durationSeconds: 3.1, fps: 24, canvasWidth: 464, canvasHeight: 464 });
    expect(result.ok).toBe(true);
  });

  it("外形屏按画布比例分配输出尺寸", () => {
    const result = planVideoAtlas({ durationSeconds: 2, fps: 12, canvasWidth: 390, canvasHeight: 450 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.output.width / result.plan.output.height).toBeCloseTo(390 / 450, 1);
  });

  it("帧数上限生效，并且给出说明", () => {
    const result = planVideoAtlas({ durationSeconds: 3, fps: 24, canvasWidth: 464, canvasHeight: 464, maxFrames: 30 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.frameCount).toBe(30);
    expect(result.plan.notes.join(" ")).toContain("上限");
  });

  it("时长非法时给出可读的错误", () => {
    const result = planVideoAtlas({ durationSeconds: Number.NaN, fps: 24, canvasWidth: 464, canvasHeight: 464 });
    expect(result.ok).toBe(false);
  });
});

describe("cropRectFor 按画布比例居中裁切", () => {
  it("16:9 视频喂给方屏 → 取中间正方形，左右看不见的部分不编码", () => {
    expect(cropRectFor(1920, 1080, 464, 464)).toEqual({ x: 420, y: 0, width: 1080, height: 1080 });
  });

  it("竖屏视频喂给方屏 → 取中间正方形，上下看不见的部分不编码", () => {
    expect(cropRectFor(1080, 1920, 464, 464)).toEqual({ x: 0, y: 420, width: 1080, height: 1080 });
  });

  it("视频比例与画布一致时整帧使用", () => {
    expect(cropRectFor(1080, 1080, 464, 464)).toEqual({ x: 0, y: 0, width: 1080, height: 1080 });
    expect(cropRectFor(390, 450, 390, 450)).toEqual({ x: 0, y: 0, width: 390, height: 450 });
  });

  it("非正方形画布：按比例取最大化区域", () => {
    const rect = cropRectFor(1080, 1920, 390, 450);
    expect(rect.width / rect.height).toBeCloseTo(390 / 450, 2);
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
  });
});
