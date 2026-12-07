/**
 * 新增文件（HoroSmith 2026-12-10，dev.14）：数据源取值归一化。
 *
 * 背景：`source` 在格式规范里既能写「指标名称」（timeHour），也能写「不带 0x 的十六进制代码」（0811）。
 * 用户从别人的表盘 manifest.xml、解包出来的 XML 或聊天记录里抄过来的是 `0x0811`、`0811`、
 * `小时`、`TIMEHOUR` 这类等价写法，校验器只能报一句「source 必须为指标名称或不带 0x 的十六进制代码」，
 * 用户既看不出哪里错、也不知道该填什么，导出就一直卡着（真机反馈：
 * `Resources/DataItemImageNumber[@name='ImageNumber1']` 只差这一条错）。
 *
 * 这个模块把等价写法收敛成规范值，供「导出前自动修复」（core/projectRepair.ts）和界面提示共用：
 *   1. 名称大小写不一致 → 目录里的规范名称；
 *   2. 中文指标名（device-definition/dataSourceLabels.ts）→ 规范名称；
 *   3. 带 0x 前缀的十六进制 → 去掉前缀；能唯一对上指标名称时直接换成名称；
 *   4. 已经是规范值的原样返回。
 * 认不出来的写法返回 null —— 那才需要用户自己选，绝不会瞎猜一个数据源。
 */
import { getDeviceProfile, type DeviceType } from "../device-definition";
import { DATA_SOURCE_LABELS } from "../device-definition/dataSourceLabels";

/** 设备数据源编码固定为 2 字节，也就是 4 个十六进制字符。 */
const DATA_SOURCE_HEX_LENGTH = 4;

export interface DataSourceNormalization {
  /** 规范值：指标名称，或 4 位大写十六进制代码。 */
  value: string;
  /** 改了什么（中文短句，可直接展示）；本来就是规范值时为空。 */
  reason?: string;
}

function hexCharacters(value: string): string | null {
  const stripped = value.replace(/^0[xX]/, "");
  if (!/^[0-9a-fA-F]+$/.test(stripped) || stripped.length !== DATA_SOURCE_HEX_LENGTH) return null;
  return stripped.toUpperCase();
}

/**
 * 把用户/外部文件里的数据源写法归一化成规范值；无法识别时返回 null。
 * 只做等价改写（同一个数据源的不同写法），不会把 A 指标替换成 B 指标。
 */
export function normalizeDataSource(device: DeviceType, raw: string): DataSourceNormalization | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;
  const codes = getDeviceProfile(device).dataSources.codes;
  const names = Object.keys(codes);
  const trimmedReason = text === raw ? undefined : "去掉首尾空格";

  if (codes[text]) return { value: text, reason: trimmedReason };

  const caseInsensitive = names.find((name) => name.toLowerCase() === text.toLowerCase());
  if (caseInsensitive) return { value: caseInsensitive, reason: "指标名称大小写不一致" };

  const labelled = names.find((name) => DATA_SOURCE_LABELS[name] === text);
  if (labelled) return { value: labelled, reason: "中文指标名换成代码里的名称" };

  const hex = hexCharacters(text);
  if (!hex) return null;
  const byCode = names.filter((name) => codes[name]?.toUpperCase() === hex);
  // 少数编码被两个指标共用（例如 2831 = 当前湿度 / 明天天气），这时只去掉 0x、保留十六进制原样，
  // 由用户在属性面板里自己选；绝不替用户猜一个。
  if (byCode.length === 1) {
    return {
      value: byCode[0]!,
      reason: text.length === hex.length ? "十六进制代码换成指标名称" : "去掉 0x 前缀并换成指标名称",
    };
  }
  if (text.length === hex.length) return null;
  return { value: hex, reason: "去掉 0x 前缀" };
}

/** 该值是不是当前设备认识的写法（含等价写法）。 */
export function isNormalizableDataSource(device: DeviceType, raw: string): boolean {
  return normalizeDataSource(device, raw) !== null;
}
