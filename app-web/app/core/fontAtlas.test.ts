/**
 * 新增测试（HoroSmith 2026-12-09，dev.11）：TTF → 数字图集的行盒几何。
 * 期望值取自 docs/format/font-atlas-evidence.md §3（RobotoStatic-Regular，size=72）。
 */
import { describe, expect, it } from "vitest";
import {
  atlasChars,
  defaultAtlasFontSize,
  fontFamilyName,
  planDigitAtlas,
} from "./fontAtlas";

// Roboto：upem=2048，hhea ascender=1900 / descender=-500，数字 advance=1151。
const UPEM = 2048;
const scale = (units: number, size: number) => (units / UPEM) * size;
const roboMetrics = (size = 72) => ({
  ascent: scale(1900, size),
  // 接口约定 descent 是正数（浏览器 fontBoundingBoxDescent 也是正数）
  descent: -scale(-500, size),
  advances: Array.from({ length: 12 }, () => scale(1151, size)),
});

describe("字体图集几何", () => {
  it("按行盒公式推导帧尺寸与基线（Roboto size=72 → 41×85，基线 67）", () => {
    const plan = planDigitAtlas(atlasChars(12), roboMetrics(72));
    expect(plan.frameWidth).toBe(41);
    expect(plan.frameHeight).toBe(85);
    expect(plan.baseline).toBe(67);
    expect(plan.chars).toHaveLength(12);
  });

  it("小字号同理（size=36 → 21×43，基线 34）", () => {
    const plan = planDigitAtlas(atlasChars(12), roboMetrics(36));
    expect(plan.frameWidth).toBe(21);
    expect(plan.frameHeight).toBe(43);
    expect(plan.baseline).toBe(34);
  });

  it("padding / spacing 只影响帧尺寸，不改变基线规则", () => {
    const plan = planDigitAtlas(atlasChars(12), roboMetrics(72), {
      padTop: 4,
      padBottom: 2,
      padLeft: 1,
      padRight: 3,
      spacing: 2,
    });
    expect(plan.frameHeight).toBe(4 + 67 + 18 + 2);
    expect(plan.frameWidth).toBe(1 + Math.ceil(scale(1151, 72) + 2) + 3);
    expect(plan.baseline).toBe(4 + 67);
  });

  it("帧宽按最宽字符算（等宽数字之外也不会被裁）", () => {
    const metrics = { ascent: 10, descent: 3, advances: [5, 12, 7] };
    const plan = planDigitAtlas(["1", "0", "-"], metrics);
    expect(plan.frameWidth).toBe(12);
    expect(plan.frameHeight).toBe(13);
  });

  it("字符集与默认字号来自规格", () => {
    expect(atlasChars(10)).toHaveLength(10);
    expect(atlasChars(11)).toEqual([...atlasChars(10), "-"]);
    expect(atlasChars(12)).toEqual([...atlasChars(11), "."]);
    // 464 短边 × profile large_time ratio 0.1552 ≈ 72
    expect(defaultAtlasFontSize(464)).toBe(72);
    expect(defaultAtlasFontSize(0)).toBe(72);
  });

  it("字体族名按内容哈希，内容不同就不会撞名", () => {
    const first = new Uint8Array([1, 2, 3, 4]);
    const second = new Uint8Array([1, 2, 3, 5]);
    expect(fontFamilyName(first)).toBe(fontFamilyName(new Uint8Array([1, 2, 3, 4])));
    expect(fontFamilyName(first)).not.toBe(fontFamilyName(second));
  });
});
