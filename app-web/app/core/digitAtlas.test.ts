/**
 * 新增测试（HoroSmith 2026-12-09，dev.11）：数字图集帧序映射。
 * 对应真机反馈「数字图集选完之后怎么把图片匹配为相应数字」。
 */
import { describe, expect, it } from "vitest";
import {
  autoMapDigitFrames,
  digitSlots,
  guessSlotFromName,
  mappedFramePaths,
  missingSlots,
  sampleDigits,
} from "./digitAtlas";

describe("数字图集帧序", () => {
  it("10/11/12 帧的槽位表符合规格（帧 10 负号、帧 11 小数点）", () => {
    const ten = digitSlots(10);
    expect(ten).toHaveLength(10);
    expect(ten.map((slot) => slot.char)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);

    const eleven = digitSlots(11);
    expect(eleven).toHaveLength(11);
    expect(eleven[10]).toMatchObject({ kind: "minus", char: "-" });

    const twelve = digitSlots(12);
    expect(twelve).toHaveLength(12);
    expect(twelve[11]).toMatchObject({ kind: "decimal", char: "." });
    // 越界帧数收敛到 10..12
    expect(digitSlots(3)).toHaveLength(10);
    expect(digitSlots(40)).toHaveLength(12);
  });

  it("从文件名认数字与符号", () => {
    expect(guessSlotFromName("0.png")?.index).toBe(0);
    expect(guessSlotFromName("9.png")?.index).toBe(9);
    expect(guessSlotFromName("num_s_3.png")?.index).toBe(3);
    expect(guessSlotFromName("digits/num_l_8.PNG")?.index).toBe(8);
    expect(guessSlotFromName("minus.png")?.index).toBe(10);
    expect(guessSlotFromName("dash_2.png")?.index).toBe(10);
    expect(guessSlotFromName("负号.png")?.index).toBe(10);
    expect(guessSlotFromName("dot.png")?.index).toBe(11);
    expect(guessSlotFromName("point_small.png")?.index).toBe(11);
    expect(guessSlotFromName("小数点.png")?.index).toBe(11);
    // 有歧义 / 认不出：交给用户手动指定，不瞎猜
    expect(guessSlotFromName("10.png")).toBeNull();
    expect(guessSlotFromName("logo.png")).toBeNull();
  });

  it("一批图片按文件名排进槽位（与导入顺序无关）", () => {
    const paths = ["7.png", "3.png", "minus.png", "0.png", "logo.png", "3_again" + ".png", "1.png", "2.png"];
    const mapping = autoMapDigitFrames(paths, 11);
    expect(mapping.frames).toHaveLength(11);
    expect(mapping.frames[0]).toBe("0.png");
    expect(mapping.frames[3]).toBe("3.png");
    expect(mapping.frames[7]).toBe("7.png");
    expect(mapping.frames[10]).toBe("minus.png");
    // "3_again.png" 名字里也有 3，但 3 号槽已经被 3.png 占了 → 算冲突，不静默丢掉
    expect(mapping.unmatched).toEqual(["logo.png"]);
    expect(mapping.duplicated).toEqual(["3_again.png"]);
    expect(missingSlots(mapping)).toEqual([4, 5, 6, 8, 9]);
    // 有缺帧时不能直接拿去写 ImageArray（否则数字会整体错位）
    expect(mappedFramePaths(mapping)).toHaveLength(6);
  });

  it("同一槽位被两张图抢时不静默丢弃", () => {
    const mapping = autoMapDigitFrames(["3.png", "three.png", "num_3.png"], 10);
    expect(mapping.frames[3]).toBe("3.png");
    expect(mapping.duplicated).toEqual(["num_3.png"]);
  });

  it("拼接预览按总位数 / 小数位拼样例", () => {
    expect(sampleDigits({ totalDigits: "2", decimalDigits: "0" })).toBe("12");
    expect(sampleDigits({ totalDigits: "4", decimalDigits: "2" })).toBe("1234.55");
    expect(sampleDigits({})).toBe("12");
  });
});
