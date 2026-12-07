/**
 * 新增测试（HoroSmith 2026-12-10，dev.14）：数据源写法归一化。
 *
 * 覆盖真机上卡住导出的那条错误：`source` 被写成 `0x0811` / `小时` / `TIMEHOUR` 这类等价形式。
 * 归一化只允许「同一个数据源的不同写法」，认不出来的必须返回 null（不能替用户猜指标）。
 */
import { describe, expect, it } from "vitest";
import { normalizeDataSource } from "./dataSourceValue";

describe("normalizeDataSource", () => {
  const device = "O62" as const;

  it("keeps canonical names untouched", () => {
    expect(normalizeDataSource(device, "timeHour")).toEqual({ value: "timeHour", reason: undefined });
    expect(normalizeDataSource(device, "timeMinute")).toEqual({ value: "timeMinute", reason: undefined });
  });

  it("strips a 0x prefix and resolves the hex code to its metric name", () => {
    expect(normalizeDataSource(device, "0x0811")).toEqual({
      value: "timeHour",
      reason: "去掉 0x 前缀并换成指标名称",
    });
    expect(normalizeDataSource(device, "0X1011")?.value).toBe("timeMinute");
    expect(normalizeDataSource(device, "0x1811")?.value).toBe("timeSecond");
  });

  it("resolves a bare hex code to its metric name", () => {
    expect(normalizeDataSource(device, "0811")).toEqual({ value: "timeHour", reason: "十六进制代码换成指标名称" });
  });

  it("accepts Chinese labels and different casing", () => {
    expect(normalizeDataSource(device, "小时")?.value).toBe("timeHour");
    expect(normalizeDataSource(device, "TIMEHOUR")?.value).toBe("timeHour");
    expect(normalizeDataSource(device, "timehour")?.value).toBe("timeHour");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeDataSource(device, " timeHour ")).toEqual({ value: "timeHour", reason: "去掉首尾空格" });
  });

  it("keeps a 0x-prefixed code that two metrics share as bare hex", () => {
    // 2831 同时是「当前湿度」和「明天天气」——不能替用户选，只去掉 0x。
    expect(normalizeDataSource(device, "0x2831")).toEqual({ value: "2831", reason: "去掉 0x 前缀" });
  });

  it("returns null for values it cannot recognize", () => {
    expect(normalizeDataSource(device, "")).toBeNull();
    expect(normalizeDataSource(device, "bad-name!")).toBeNull();
    expect(normalizeDataSource(device, "timeYear")).toBeNull();
    expect(normalizeDataSource(device, "0x08")).toBeNull();
  });
});
