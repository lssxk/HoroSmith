/**
 * 新增测试（HoroSmith 2026-12-10，dev.14）：「添加组件」可以带初始属性。
 *
 * 手机端「数字时间」要能直接建成分钟 / 秒（source=timeMinute / timeSecond），
 * 以前 addComponentWithDefaults 只传类型，属性全用格式默认值，建完还得手动改数据源。
 */
import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "../store/editorStore";
import { addComponentWithDefaults } from "./componentSetup";

describe("addComponentWithDefaults", () => {
  beforeEach(() => useEditorStore.getState().resetProject("O62"));

  it("把 attrs 一并写进新资源，而不是只用格式默认值", async () => {
    const id = await addComponentWithDefaults("DataItemText", {
      attrs: { string: "下班", w: "120", h: "40", fontSize: "28" },
    });
    const resource = useEditorStore.getState().project.resources.find((entry) => entry.id === id);
    expect(resource?.attrs.string).toBe("下班");
    expect(resource?.attrs.w).toBe("120");
    // 文字的 Content 子项仍然自动补齐，导出不会因为缺数据源被拦
    expect(resource?.children[0]?.attrs.source).toBe("timeHour");
  });

  it("不传 attrs 时保持格式默认值（文字是 %d）", async () => {
    const id = await addComponentWithDefaults("DataItemText");
    const resource = useEditorStore.getState().project.resources.find((entry) => entry.id === id);
    expect(resource?.attrs.string).toBe("%d");
  });
});
