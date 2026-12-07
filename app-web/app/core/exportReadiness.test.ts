/**
 * 新增测试（HoroSmith 2026-12-05，dev.5）：导出前最容易踩的两个坑。
 * 1. 快速添加文字时没有 Content 子项 → 校验错误 → 编译按钮被拦；
 * 2. 进度条没有 ref → 编译直接抛「引用了不存在的资源」。
 * 这里用最小项目走一遍 validateProject + compileWatchface，确保导出链路可用。
 */
import { describe, expect, it } from "vitest";
import { createBlankProject } from "./model";
import { validateProject } from "./validation";
import { compileWatchface, createCompileInput } from "./compiler/index";
import { getDeviceDefinition } from "../device-definition";
import { useEditorStore } from "../store/editorStore";

const ONE_PIXEL_PNG = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "base64",
));

describe("导出就绪", () => {
  it("手机端添加文字会自动补 Content 子项，校验无错误", () => {
    useEditorStore.getState().resetProject("O62");
    useEditorStore.getState().addResourceToCanvas("DataItemText", {
      string: "文字",
      w: "120",
      h: "40",
      fontSize: "28",
    });
    const project = useEditorStore.getState().project;
    const text = project.resources.find((entry) => entry.type === "DataItemText");
    expect(text?.children.length).toBe(1);
    expect(text?.children[0]?.attrs.source).toBe("timeHour");
    expect(validateProject(project).filter((entry) => entry.severity === "error")).toEqual([]);
  });

  it("进度环绑定图片后校验无错误且能编译出 resource.bin", async () => {
    const project = createBlankProject("O62");
    const blob = new Blob([ONE_PIXEL_PNG as unknown as BlobPart], { type: "image/png" });
    project.assets["generated/progress_bar.png"] = {
      path: "generated/progress_bar.png",
      blob,
      url: "blob:progress",
      width: 1,
      height: 1,
    };
    project.resources.push({
      id: "image",
      type: "Image",
      attrs: {
        name: "进度条素材",
        src: "generated/progress_bar.png",
        compressMethod: "RLEReversed",
        format: "RGBA32",
      },
      children: [],
    });
    project.resources.push({
      id: "progress",
      type: "DataItemArcProgressBar",
      attrs: {
        name: "电量环",
        source: "systemStatusBattery",
        ref: "@进度条素材",
        valueStart: "0",
        valueRange: "100",
        pivotX: "50",
        pivotY: "50",
        angleStart: "0",
        angleRange: "360",
        barRadius: "40",
        barWidth: "8",
        endingStyle: "round",
      },
      children: [],
    });
    project.themes[0]!.layouts.push({ id: "layout", attrs: { ref: "@电量环", x: "232", y: "232" } });

    expect(validateProject(project).filter((entry) => entry.severity === "error")).toEqual([]);
    const result = await compileWatchface(createCompileInput(project), { device: getDeviceDefinition("O62") });
    expect(result.size).toBeGreaterThan(0);
    expect(result.faceCount).toBe(1);
  });
});
