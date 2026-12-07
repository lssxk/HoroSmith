/**
 * 数字图集帧序（新增：HoroSmith 2026-12-09，dev.11）
 *
 * 规格（A 级实测，见 docs/format/font-atlas-spec.md §2）：
 *   帧 0..9 = '0'..'9'，帧 10 = 负号 '-'，帧 11 = 小数点 '.'（只有需要小数时才有第 12 帧）。
 * 设备/预览渲染器按「字符 → 帧下标」直接取图（`TextAndNumberRenderer`：
 * `token === "-" ? 10 : token === "." ? 11 : Number(token)`）。
 *
 * 用户反馈「数字图集选完之后怎么把图片匹配为相应数字」：以前导入多张图只按文件名排序，
 * 界面上既看不到「第几张图是哪个字符」，也没有办法调整。这里提供纯逻辑：
 * 1. `guessSlotFromName` 从文件名猜槽位（`num_s_3.png` → 3，`minus.png` → 负号）；
 * 2. `autoMapDigitFrames` 一次把一批图排进槽位，并报出缺失/多余；
 * 3. `digitSlots` / `sampleDigits` 供界面渲染槽位列表与拼接预览。
 *
 * 这里只做加法式拼接：**不改格式字段**，也不猜「设备怎么用 `.` 帧」。
 */

export type DigitSlotKind = "digit" | "minus" | "decimal";

export interface DigitSlot {
  /** 帧下标（0 起），就是 ImageArray 子项顺序。 */
  index: number;
  kind: DigitSlotKind;
  /** 该槽位对应的字符；渲染时按它取帧。 */
  char: string;
  /** 界面上显示的名字。 */
  label: string;
}

/** 数字图集允许的帧数：10（只有数字）、11（+负号）、12（+小数点）。 */
export const DIGIT_FRAME_COUNTS = [10, 11, 12] as const;

export function clampFrameCount(frameCount: number): number {
  const rounded = Math.round(Number.isFinite(frameCount) ? frameCount : 12);
  return Math.min(12, Math.max(10, rounded));
}

/** 按帧数展开槽位表。 */
export function digitSlots(frameCount = 12): DigitSlot[] {
  const count = clampFrameCount(frameCount);
  const slots: DigitSlot[] = [];
  for (let index = 0; index < 10; index += 1) {
    slots.push({ index, kind: "digit", char: String(index), label: String(index) });
  }
  if (count >= 11) slots.push({ index: 10, kind: "minus", char: "-", label: "负号 -" });
  if (count >= 12) slots.push({ index: 11, kind: "decimal", char: ".", label: "小数点 ." });
  return slots;
}

const MINUS_WORDS = ["minus", "dash", "hyphen", "neg", "negative", "sub", "负号", "减号", "负"];
const DECIMAL_WORDS = ["decimal", "dot", "point", "period", "小数点", "小数", "点"];

export interface SlotGuess {
  index: number;
  char: string;
  kind: DigitSlotKind;
}

/**
 * 从文件名猜它对应哪个槽位。
 *
 * 规则（按优先级）：
 * 1. 含 minus/dash/负号 这类词 → 负号槽（帧 10）；
 * 2. 含 dot/point/decimal/小数点 这类词 → 小数点槽（帧 11）；
 * 3. 否则取**最后一段**是单字符数字的 token（`num_s_3.png` → 3，`0.png` → 0）；
 * 4. 都认不出返回 null（`10.png` 这种有歧义的不猜，交给用户手动指定）。
 */
export function guessSlotFromName(fileName: string, frameCount = 12): SlotGuess | null {
  const count = clampFrameCount(frameCount);
  const base = fileName.replaceAll("\\", "/").split("/").at(-1) ?? fileName;
  const stem = base.replace(/\.[^.]+$/, "").toLowerCase();
  const words = stem.split(/[^a-z0-9\u4e00-\u9fa5]+/).filter(Boolean);
  for (const word of words) {
    if (MINUS_WORDS.includes(word)) return count >= 11 ? { index: 10, char: "-", kind: "minus" } : null;
    if (DECIMAL_WORDS.includes(word)) return count >= 12 ? { index: 11, char: ".", kind: "decimal" } : null;
  }
  for (let cursor = words.length - 1; cursor >= 0; cursor -= 1) {
    const word = words[cursor]!;
    if (/^[0-9]$/.test(word)) return { index: Number(word), char: word, kind: "digit" };
  }
  if (/^[0-9]$/.test(stem)) return { index: Number(stem), char: stem, kind: "digit" };
  return null;
}

export interface DigitFrameMapping {
  /** 长度 = 帧数；null 表示这一帧还缺图。 */
  frames: Array<string | null>;
  /** 认不出槽位的图片（放在列表末尾，等用户手动指定）。 */
  unmatched: string[];
  /** 抢了同一个槽位的后到图片（保留第一张，其余算冲突）。 */
  duplicated: string[];
}

/**
 * 一批图片按文件名排进槽位。
 *
 * 不排序输入也能用：槽位来自文件名，跟导入顺序无关。认不出名字的图不会被静默丢掉，
 * 而是进 `unmatched`，界面会把它们摆出来让用户手动指。
 */
export function autoMapDigitFrames(paths: readonly string[], frameCount = 12): DigitFrameMapping {
  const count = clampFrameCount(frameCount);
  const frames: Array<string | null> = Array.from({ length: count }, () => null);
  const unmatched: string[] = [];
  const duplicated: string[] = [];
  for (const path of paths) {
    const guess = guessSlotFromName(path, count);
    if (!guess) {
      unmatched.push(path);
      continue;
    }
    if (frames[guess.index]) {
      duplicated.push(path);
      continue;
    }
    frames[guess.index] = path;
  }
  return { frames, unmatched, duplicated };
}

export function missingSlots(mapping: DigitFrameMapping): number[] {
  const missing: number[] = [];
  mapping.frames.forEach((path, index) => {
    if (!path) missing.push(index);
  });
  return missing;
}

/** 已排好序的帧（跳过空槽），用于直接写进 ImageArray —— 有缺帧时不要用它。 */
export function mappedFramePaths(mapping: DigitFrameMapping): string[] {
  return mapping.frames.filter((path): path is string => Boolean(path));
}

function attrNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * 拼接预览用的样本文本：按组件的总位数 / 小数位拼一串数字。
 * （不是设备真实取值，只用来肉眼确认「每张图确实贴在它该在的位置」。）
 */
export function sampleDigits(
  attrs: Record<string, string | undefined>,
  overrides: { totalDigits?: number; decimalDigits?: number } = {},
): string {
  const total = Math.max(1, Math.min(10, Math.round(overrides.totalDigits ?? attrNumber(attrs.totalDigits, 2))));
  const decimals = Math.max(0, Math.min(4, Math.round(overrides.decimalDigits ?? attrNumber(attrs.decimalDigits, 0))));
  const digits = "1234567890".repeat(2).slice(0, total);
  return decimals > 0 ? `${digits}.${"5".repeat(decimals)}` : digits;
}
