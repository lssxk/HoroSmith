/**
 * 新增测试（HoroSmith 2026-12-07，2.1.1）：导出文件名归一化 6 条。
 * 真机反馈「导出的文件都叫 resource.bin，分不清谁是谁」，改文件名必须保证：
 * 空值回落默认、自动补 .bin、非法字符与路径分隔符被替换、长度受限。
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_EXPORT_FILE_NAME, exportFileNameOf, normalizeExportFileName } from "./exportName";

describe("导出文件名", () => {
  it("没填时用 resource.bin", () => {
    expect(normalizeExportFileName("")).toBe(DEFAULT_EXPORT_FILE_NAME);
    expect(normalizeExportFileName("   ")).toBe(DEFAULT_EXPORT_FILE_NAME);
    expect(normalizeExportFileName(undefined)).toBe(DEFAULT_EXPORT_FILE_NAME);
  });

  it("自动补 .bin 且大小写不重复补", () => {
    expect(normalizeExportFileName("我的表盘")).toBe("我的表盘.bin");
    expect(normalizeExportFileName("my_face")).toBe("my_face.bin");
    expect(normalizeExportFileName("my_face.BIN")).toBe("my_face.BIN");
  });

  it("路径分隔符与非法字符换成下划线（不能写到别的目录）", () => {
    expect(normalizeExportFileName("../../etc/passwd")).toBe("etc_passwd.bin");
    expect(normalizeExportFileName("a\\b:c*d")).toBe("a_b_c_d.bin");
    expect(normalizeExportFileName("..")).toBe("表盘.bin");
  });

  it("长度受限，不会写出超长文件名", () => {
    const long = "x".repeat(200);
    expect(normalizeExportFileName(long).length).toBeLessThanOrEqual(120);
  });

  it("工程里没设置时回落默认值", () => {
    expect(exportFileNameOf({ description: {} })).toBe(DEFAULT_EXPORT_FILE_NAME);
    expect(exportFileNameOf({ description: { exportFileName: "111" } })).toBe("111.bin");
  });
});
