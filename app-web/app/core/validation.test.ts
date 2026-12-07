/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-10：
 * 跟随 dev.14 校验文案更新断言；补 0x0811 → timeHour 用例
 * 上游：vendor/VelaWatchFaceEditor/src/core/validation.test.ts；改动明细见 app-web/MODIFICATIONS.md。
 */

import { describe, expect, it } from "vitest";
import { getDataSourceValidationError, sortDiagnostics, validateProject } from "./validation";
import { createBlankProject, type Diagnostic } from "./model";

describe("validation helpers", () => {
  const defaultDevice = createBlankProject().device;

  describe("getDataSourceValidationError", () => {
    it("returns null for empty value", () => {
      expect(getDataSourceValidationError(defaultDevice, "")).toBeNull();
    });

    it("identifies unknown data source names matching error list pattern", () => {
      expect(getDataSourceValidationError(defaultDevice, "timeYear")).toEqual({
        code: "unknown-data-source",
        message: "未知数据源 timeYear（可填 timeHour（小时）、timeMinute（分钟）、timeSecond（秒）这类指标名称）",
      });
      expect(getDataSourceValidationError(defaultDevice, "fakeSource")).toEqual({
        code: "unknown-data-source",
        message: "未知数据源 fakeSource（可填 timeHour（小时）、timeMinute（分钟）、timeSecond（秒）这类指标名称）",
      });
    });

    it("identifies odd-length hexadecimal codes", () => {
      expect(getDataSourceValidationError(defaultDevice, "123")).toEqual({
        code: "odd-length-data-source",
        message: "source 的十六进制代码必须为偶数长度（当前值「123」）",
      });
    });

    it("identifies invalid data source patterns", () => {
      expect(getDataSourceValidationError(defaultDevice, "bad-name!")).toEqual({
        code: "invalid-data-source",
        message: "source 必须为指标名称或不带 0x 的十六进制代码（当前值「bad-name!」，可填 timeHour（小时）、timeMinute（分钟）、timeSecond（秒）这类指标名称）",
      });
    });

    it("accepts valid and supported data source", () => {
      expect(getDataSourceValidationError(defaultDevice, "dateYear")).toBeNull();
      expect(getDataSourceValidationError(defaultDevice, "0812")).toBeNull();
    });

    it("tells the user which value a 0x-prefixed hex code should become", () => {
      // 真机反馈的原始错误：source 写成 0x 前缀的十六进制。提示里要带上当前值和改法。
      expect(getDataSourceValidationError(defaultDevice, "0x0811")).toEqual({
        code: "invalid-data-source",
        message: "source 必须为指标名称或不带 0x 的十六进制代码（当前值「0x0811」，应改成「timeHour」）",
      });
    });
  });

  describe("sortDiagnostics", () => {
    it("sorts diagnostics strictly by error > warning > info", () => {
      const input: Diagnostic[] = [
        { id: "1", severity: "info", code: "unused-asset", message: "提示1", location: "项目文件" },
        { id: "2", severity: "warning", code: "missing-theme-preview", message: "警告1", location: "Theme" },
        { id: "3", severity: "error", code: "unknown-data-source", message: "错误1", location: "Text" },
        { id: "4", severity: "info", code: "indexed8-color-check", message: "提示2", location: "Image" },
        { id: "5", severity: "error", code: "duplicate-name", message: "错误2", location: "Resources" },
      ];

      const sorted = sortDiagnostics(input);
      expect(sorted.map((item) => item.severity)).toEqual([
        "error",
        "error",
        "warning",
        "info",
        "info",
      ]);
      expect(sorted.map((item) => item.id)).toEqual(["3", "5", "2", "1", "4"]);
    });
  });

  describe("Slot extraChildren validation", () => {
    it("正确识别 Slot 的 Position 子节点，不产生 Slot/Item.x 未进入规范的误判", () => {
      const project = createBlankProject();
      project.resources.push({
        id: "w1",
        type: "Widget",
        attrs: { name: "Widget1" },
        children: [],
      });
      project.resources.push({
        id: "s1",
        type: "Slot",
        attrs: { name: "Slot1", type: "widget", movable: "true" },
        children: [
          { id: "c1", tag: "Item", attrs: { ref: "@Widget1" } },
          { id: "c2", tag: "Position", attrs: { x: "72", y: "199" } },
          { id: "c3", tag: "Position", attrs: { x: "72", y: "334" } },
        ],
      });
      const diagnostics = validateProject(project);
      const slotDiagnostics = diagnostics.filter((d) => d.location.includes("Slot1"));
      expect(slotDiagnostics).toEqual([]);
    });
  });

  describe("Theme recolorTable validation", () => {
    it("正确识别 Theme 的 recolorTable、bg、fg 等官方属性，不产生未进入规范的报错", () => {
      const project = createBlankProject();
      project.resources.push({
        id: "img1",
        type: "Image",
        attrs: { name: "Image1", src: "preview.png" },
        children: [],
      });
      project.resources.push({
        id: "img12",
        type: "Image",
        attrs: { name: "Image12", src: "bg.png" },
        children: [],
      });
      project.assets["preview.png"] = { path: "preview.png", blob: new Blob(), url: "blob://preview", width: 100, height: 100 };
      project.assets["bg.png"] = { path: "bg.png", blob: new Blob(), url: "blob://bg", width: 100, height: 100 };
      project.themes[0]!.attrs = {
        type: "normal",
        name: "样式1",
        bgColor: "#000000",
        preview: "@Image1",
        recolorTable: "#ffffff,#1f1f1f,#ea3232",
        bg: "@Image12",
        fg: "",
      };
      const diagnostics = validateProject(project);
      const themeDiagnostics = diagnostics.filter((d) => d.location.startsWith("Theme") && d.code === "unknown-manifest-attribute");
      expect(themeDiagnostics).toEqual([]);
    });
  });

  /**
   * 新增（HoroSmith 2026-12-06，dev.7）：等于格式默认值的属性等价于没写，不该按「设备不支持」拦截。
   * 这条是用户 12 个导出错误里占比最大的一类（O62 + supportRecolor="false"）。
   */
  describe("默认值属性与设备能力", () => {
    function projectWithPointer(supportRecolor: string): ReturnType<typeof createBlankProject> {
      const project = createBlankProject("O62");
      project.resources = [
        {
          id: "image-1",
          type: "Image",
          attrs: { name: "pointer", src: "art/pointer.png", compressMethod: "RLEReversed", format: "RGBA32", recolorEnable: "false" },
          children: [],
        },
        {
          id: "pointer-1",
          type: "DataItemPointer",
          attrs: {
            name: "Pointer1",
            source: "timeSecond",
            ref: "@pointer",
            parameter: "1000",
            supportRecolor,
            pivotX: "6",
            pivotY: "140",
            angleStart: "0",
            angleRange: "360",
          },
          children: [],
        },
      ];
      project.assets["art/pointer.png"] = { path: "art/pointer.png", blob: new Blob(), url: "blob://pointer", width: 12, height: 140 };
      return project;
    }

    it("值等于格式默认值时不再报「设备不支持该属性」", () => {
      const diagnostics = validateProject(projectWithPointer("false"));
      expect(diagnostics.filter((d) => d.code === "unsupported-device-attribute")).toEqual([]);
    });

    it("值偏离默认值（真的要用这个特性）时仍然报错", () => {
      const diagnostics = validateProject(projectWithPointer("true"));
      expect(diagnostics.some((d) => d.code === "unsupported-device-attribute")).toBe(true);
    });
  });
});
