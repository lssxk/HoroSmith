/**
 * 新增文件（HoroSmith 2026-12-07，2.1.1）：导出文件名。
 *
 * 真机反馈：每块表盘导出的文件都叫 `resource.bin`，下载目录里多个表盘互相覆盖 / 根本分不清。
 * 现在在「项目属性」子页面里可以自定义文件名（存在 `description.xml` 的 `exportFileName` 里，
 * 跟工程一起保存、重开仍在）。文件名只允许是单段文件名：去掉路径分隔符与非法字符，自动补 `.bin`。
 */
import type { WatchfaceProject } from "./model";

export const DEFAULT_EXPORT_FILE_NAME = "resource.bin";
export const MAX_EXPORT_FILE_NAME_LENGTH = 120;

/** 把用户输入整理成一个安全的单段文件名（空输入回落到 resource.bin）。 */
export function normalizeExportFileName(raw: string | undefined | null): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return DEFAULT_EXPORT_FILE_NAME;
  const sanitized = trimmed
    // 路径分隔符、Windows/Android 不允许的字符一律换成下划线
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    // 去掉首尾的点 / 空格 / 下划线，避免 ".._" 之类的相对路径前缀混进文件名
    .replace(/^[.\s_]+/, "")
    .replace(/[.\s]+$/, "");
  const base = sanitized || "表盘";
  const withSuffix = /\.bin$/i.test(base) ? base : `${base}.bin`;
  return withSuffix.slice(0, MAX_EXPORT_FILE_NAME_LENGTH);
}

/** 工程当前导出文件名（未设置时是 resource.bin）。 */
export function exportFileNameOf(project: Pick<WatchfaceProject, "description">): string {
  return normalizeExportFileName(project.description.exportFileName);
}
