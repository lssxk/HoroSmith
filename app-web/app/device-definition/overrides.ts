/**
 * 新增文件（非上游）：HoroSmith 2026-12-04。
 *
 * 机型覆盖表（ADR-06）：结构用上游 `devices/*.json`，数值以我们 A 级实测为准。
 * - O62：上游 JSON 写 466×466，但 4 个 golden 样本与 `vfc devices` 均为 **464×464**
 *   （docs/format/m1-interface.md、samples/O62/README.md）。画布尺寸必须按 464 建，
 *   否则布局坐标会整体偏移、预览图尺寸也不对。
 *
 * 引擎里不允许出现机型 if-分支：差异全部收敛在本表。
 */
import type { DeviceDefinition } from "./types";

const OVERRIDES: Record<string, Partial<DeviceDefinition["display"]>> = {
  O62: { width: 464, height: 464, cornerRadius: 232 },
};

export function applyDeviceOverrides(definition: DeviceDefinition): DeviceDefinition {
  const override = OVERRIDES[definition.deviceType];
  if (!override) return definition;
  return {
    ...definition,
    display: { ...definition.display, ...override },
  };
}
