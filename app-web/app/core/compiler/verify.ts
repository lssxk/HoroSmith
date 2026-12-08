/**
 * 新增（HoroSmith 2026-12-09，2.0.0-dev.12）：产物自检。
 *
 * 背景：dev.11 的打包器把 RLE 换成了「字节级 RLEv20」（来自逆向记录），对 RGBA32 / RGB565A8
 * 这类多字节像素会把重复计数写错单位，设备按像素解码时会越过缓冲区，装到手表上直接重启。
 * dev.12 起打包器回归上游 VelaWatchFaceEditor（GPL-3.0）原样，本文件用一个**独立解码器**
 * 把产物再解一遍，任何图像块解不开、长度对不上、预览指针指向非法位置，都在出包前拦下来。
 *
 * 判定口径来自 9 份真实 O62 表盘包（sample1~3、third/ext-01~05、真机 ext-04）：
 *   图像块 12B 头 → formatCode / 压缩标志 / 宽 / 高 / 载荷长度；
 *   压缩块 = 8B 包装头（e0 21 a5 5a + raw.length*16+pixelType）+ 像素级 RLE 流；
 *   解压长度必须等于 w*h*unit（indexed8 另加 1024 字节 BGRA 调色板）。
 */
import { readUint16, readUint32 } from "./binary";
import { inspectWatchfaceBin } from "./inspector";
import type { DeviceDefinition } from "../../device-definition";

export interface BinDefect {
  code: string;
  message: string;
  offset: number;
}

/** 压缩块包装头的 4 字节标记（样本里恒为 e0 21 a5 5a）。 */
export const RLE_WRAPPER_MAGIC = [0xe0, 0x21, 0xa5, 0x5a] as const;

/** formatCode → 一个「像素」占多少字节。0x10 = indexed8、0x06 = RGB565A8、0x00 = RGBA32。 */
export function pixelUnitSize(formatCode: number): 1 | 3 | 4 | null {
  if (formatCode === 0x10) return 1;
  if (formatCode === 0x06) return 3;
  if (formatCode === 0x00) return 4;
  return null;
}

export interface RleDecodeResult {
  bytes: Uint8Array;
  consumed: number;
}

/**
 * 解码像素级 RLE（与设备同口径）：<0x80 = 重复段（count 后跟 1 个像素），>=0x80 = 字面量段。
 * 超过 limit 或流被截断时返回 null —— 这两种情况在设备上都是越界读写。
 */
export function decodeRleStream(stream: Uint8Array, unitSize: number, limit: number): RleDecodeResult | null {
  if (unitSize <= 0 || limit < 0) return null;
  const output = new Uint8Array(limit);
  let cursor = 0;
  let index = 0;
  while (index < stream.length) {
    const control = stream[index];
    index += 1;
    if (control < 0x80) {
      if (index + unitSize > stream.length) return null;
      if (cursor + control * unitSize > limit) return null;
      for (let repeat = 0; repeat < control; repeat += 1) {
        output.set(stream.subarray(index, index + unitSize), cursor);
        cursor += unitSize;
      }
      index += unitSize;
    } else {
      const count = control & 0x7f;
      if (count === 0) return null;
      const needed = count * unitSize;
      if (index + needed > stream.length) return null;
      if (cursor + needed > limit) return null;
      output.set(stream.subarray(index, index + needed), cursor);
      cursor += needed;
      index += needed;
    }
  }
  return { bytes: output.subarray(0, cursor), consumed: index };
}

function defect(defects: BinDefect[], code: string, message: string, offset: number): void {
  defects.push({ code, message, offset });
}

interface ImageBlockCheck {
  defects: BinDefect[];
  offset: number;
  length: number;
  label: string;
}

/** 校验一个单图块（12B 资源头 + 可选 8B 包装头 + 压缩流）。 */
function checkImageBlock(check: ImageBlockCheck, bytes: Uint8Array): void {
  const { defects, offset, length, label } = check;
  if (length < 12 || offset + length > bytes.length) {
    defect(defects, "image-block-out-of-range", `${label} 长度非法：0x${length.toString(16)}`, offset);
    return;
  }
  const formatCode = bytes[offset];
  const unitSize = pixelUnitSize(formatCode);
  if (unitSize === null) {
    defect(defects, "image-format-unknown", `${label} formatCode=0x${formatCode.toString(16)} 未知`, offset);
    return;
  }
  const compression = bytes[offset + 1];
  const width = readUint16(bytes, offset + 4);
  const height = readUint16(bytes, offset + 6);
  const declared = readUint32(bytes, offset + 8);
  if (width <= 0 || height <= 0) {
    defect(defects, "image-size-invalid", `${label} 尺寸 ${width}×${height} 非法`, offset);
    return;
  }
  if (declared !== length - 12) {
    defect(defects, "image-length-mismatch", `${label} 声明的载荷 ${declared} ≠ 实际 ${length - 12}`, offset);
    return;
  }
  const expectedRaw = width * height * unitSize + (unitSize === 1 ? 1024 : 0);
  const payloadStart = offset + 12;
  const compressed = (compression & 0x04) !== 0;
  if (!compressed) {
    if (declared !== expectedRaw) {
      defect(defects, "image-raw-length-mismatch", `${label} 未压缩载荷 ${declared} ≠ ${expectedRaw}`, offset);
    }
    return;
  }
  if (declared < 8) {
    defect(defects, "image-stream-empty", `${label} 压缩载荷不足 8 字节`, offset);
    return;
  }
  for (let index = 0; index < RLE_WRAPPER_MAGIC.length; index += 1) {
    if (bytes[payloadStart + index] !== RLE_WRAPPER_MAGIC[index]) {
      defect(defects, "image-wrapper-magic", `${label} 压缩块标记不是 e0 21 a5 5a`, payloadStart);
      return;
    }
  }
  const wrapperHeader = readUint32(bytes, payloadStart + 4);
  const expectedHeader = expectedRaw * 16 + unitSize;
  if (wrapperHeader !== expectedHeader) {
    defect(
      defects,
      "image-wrapper-length",
      `${label} 包装头 ${wrapperHeader} ≠ ${expectedHeader}（原始字节 ${expectedRaw} × 16 + 像素单位 ${unitSize}）`,
      payloadStart,
    );
    return;
  }
  const stream = bytes.subarray(payloadStart + 8, offset + length);
  const decoded = decodeRleStream(stream, unitSize, expectedRaw);
  if (!decoded) {
    defect(defects, "image-rle-overflow", `${label} RLE 流解不出 ${expectedRaw} 字节（设备会越界）`, payloadStart + 8);
    return;
  }
  if (decoded.bytes.length !== expectedRaw) {
    defect(defects, "image-rle-length", `${label} 解出 ${decoded.bytes.length} 字节 ≠ ${expectedRaw}`, payloadStart + 8);
    return;
  }
  if (decoded.consumed !== stream.length) {
    defect(defects, "image-rle-trailing", `${label} RLE 流尾部多出 ${stream.length - decoded.consumed} 字节`, payloadStart + 8);
  }
}

/** 样式缩略图边长（与 `components/previewImages.tsx` 的 PREVIEW_MAX_SIDE 同一口径；引擎层不引 UI）。 */
const PREVIEW_SIDE = 326;

/**
 * 新增（HoroSmith 2026-12-07，2.1.1 修订）：图片尺寸 / 解压内存必须落在画布范围内。
 *
 * 真机致命现场：单张 1536×1152 的图（RGBA32 解压 7 MB）装上去 → 手表内存不够，
 * 表现为无限重启 / 报「系统错误」→ 恢复出厂（用户实测 resource (14).bin）。
 * 导出前的裁切修复（projectRepair）会把它裁到画布可见区域，这里是最后一道闸：
 * 任何比画布大的图像块都不许出包。
 */
function checkImageFitsCanvas(
  defects: BinDefect[],
  bytes: Uint8Array,
  offset: number,
  length: number,
  label: string,
  device: DeviceDefinition,
): void {
  if (length < 12 || offset + length > bytes.length) return;
  const width = readUint16(bytes, offset + 4);
  const height = readUint16(bytes, offset + 6);
  const canvasWidth = device.display.width;
  const canvasHeight = device.display.height;
  if (width <= canvasWidth && height <= canvasHeight) return;
  defect(
    defects,
    "image-exceeds-canvas",
    `${label} ${width}×${height} 超出画布 ${canvasWidth}×${canvasHeight}：解压内存会超出设备上限（真机会无限重启/恢复出厂）。`
    + `请把这张图/图集换成不超过画布的尺寸（图片放到画布上后会自动裁切，图集需要重新生成）`,
    offset,
  );
}

/** 校验图集块（12B 头 + 帧长表 + 每帧包装头 + 压缩流）。 */
function checkImageArrayBlock(defects: BinDefect[], bytes: Uint8Array, offset: number, length: number, label: string): void {
  if (length < 16 || offset + length > bytes.length) {
    defect(defects, "array-out-of-range", `${label} 长度非法：0x${length.toString(16)}`, offset);
    return;
  }
  const formatCode = bytes[offset];
  const frames = bytes[offset + 1];
  const compression = bytes[offset + 2];
  const width = readUint16(bytes, offset + 4);
  const height = readUint16(bytes, offset + 6);
  const declared = readUint32(bytes, offset + 8);
  if (frames <= 0) {
    defect(defects, "array-frame-count", `${label} 帧数为 0`, offset);
    return;
  }
  const tableSize = frames * 4;
  // 图集块的 +0x08 只声明「帧长表之后的字节数」（12B 头 + 帧长表不在内），与单图块不同：
  // 样本校验：len=3570 / 10 帧 → 0x08 = 3518 = 3570 - 12 - 40。
  const payloadSpan = length - 12 - tableSize;
  if (declared !== payloadSpan) {
    defect(defects, "array-length-mismatch", `${label} 声明的载荷 ${declared} ≠ 实际 ${payloadSpan}`, offset);
    return;
  }
  let cursor = offset + 12 + tableSize;
  let sum = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    const frameLength = readUint32(bytes, offset + 12 + frame * 4);
    sum += frameLength;
    cursor += frameLength;
  }
  if (sum !== declared) {
    defect(defects, "array-frame-sum", `${label} 帧长合计 ${sum} ≠ ${declared}`, offset);
    return;
  }
  if (cursor !== offset + length) {
    defect(defects, "array-frame-span", `${label} 帧区跨度与记录长度不一致`, offset);
    return;
  }
  // 逐帧复用单图块校验：帧 = 12B 头（宽高/格式同图集）+ 压缩流
  let frameOffset = offset + 12 + tableSize;
  const unitSize = pixelUnitSize(formatCode);
  if (unitSize === null) {
    defect(defects, "array-format-unknown", `${label} formatCode=0x${formatCode.toString(16)} 未知`, offset);
    return;
  }
  const expectedRaw = width * height * unitSize + (unitSize === 1 ? 1024 : 0);
  for (let frame = 0; frame < frames; frame += 1) {
    const frameLength = readUint32(bytes, offset + 12 + frame * 4);
    const frameLabel = `${label} 第 ${frame} 帧`;
    if ((compression & 0x04) === 0) {
      if (frameLength !== expectedRaw) defect(defects, "array-frame-raw", `${frameLabel} 未压缩长度 ${frameLength} ≠ ${expectedRaw}`, frameOffset);
      frameOffset += frameLength;
      continue;
    }
    if (frameLength < 8) {
      defect(defects, "array-frame-empty", `${frameLabel} 不足 8 字节`, frameOffset);
      break;
    }
    for (let index = 0; index < RLE_WRAPPER_MAGIC.length; index += 1) {
      if (bytes[frameOffset + index] !== RLE_WRAPPER_MAGIC[index]) {
        defect(defects, "array-frame-magic", `${frameLabel} 压缩块标记不是 e0 21 a5 5a`, frameOffset);
        break;
      }
    }
    const wrapperHeader = readUint32(bytes, frameOffset + 4);
    const expectedHeader = expectedRaw * 16 + unitSize;
    if (wrapperHeader !== expectedHeader) {
      defect(defects, "array-frame-wrapper", `${frameLabel} 包装头 ${wrapperHeader} ≠ ${expectedHeader}`, frameOffset);
      frameOffset += frameLength;
      continue;
    }
    const stream = bytes.subarray(frameOffset + 8, frameOffset + frameLength);
    const decoded = decodeRleStream(stream, unitSize, expectedRaw);
    if (!decoded || decoded.bytes.length !== expectedRaw || decoded.consumed !== stream.length) {
      defect(defects, "array-frame-rle", `${frameLabel} RLE 流解不出 ${expectedRaw} 字节`, frameOffset + 8);
    }
    frameOffset += frameLength;
  }
}

/** 校验整包结构：面表、记录、载荷区间、图像块、预览指针。 */
export function verifyWatchfaceBin(bytes: Uint8Array, device: DeviceDefinition): BinDefect[] {
  const defects: BinDefect[] = [];
  let inspected: ReturnType<typeof inspectWatchfaceBin>;
  try {
    inspected = inspectWatchfaceBin(bytes, device);
  } catch (error) {
    defect(defects, "bin-unreadable", error instanceof Error ? error.message : "产物无法解析", 0);
    return defects;
  }
  if (inspected.faceCount <= 0) defect(defects, "bin-no-face", "产物里没有主题面", 0);

  const blocks: { offset: number; length: number; label: string }[] = [];
  let descriptorEnd = device.binary.header.size;
  for (const [faceIndex, face] of inspected.faces.entries()) {
    for (const table of face.tables) {
      descriptorEnd = Math.max(descriptorEnd, table.offset + table.count * 0x10);
    }
    for (const table of face.tables) {
      for (const descriptor of table.descriptors) {
        const label = `面 ${faceIndex} type=${descriptor.type} id=${descriptor.id}`;
        if (descriptor.offset + descriptor.length > bytes.length) {
          defect(defects, "descriptor-payload-out-of-range", `${label} 载荷越界`, descriptor.offset);
          continue;
        }
        if (descriptor.length === 0) continue;
        blocks.push({ offset: descriptor.offset, length: descriptor.length, label });
        if (descriptor.type === 2) {
          checkImageBlock({ defects, offset: descriptor.offset, length: descriptor.length, label }, bytes);
          checkImageFitsCanvas(defects, bytes, descriptor.offset, descriptor.length, label, device);
        } else if (descriptor.type === 3) {
          checkImageArrayBlock(defects, bytes, descriptor.offset, descriptor.length, label);
          checkImageFitsCanvas(defects, bytes, descriptor.offset, descriptor.length, label, device);
        }
      }
    }
  }

  // 载荷区间：不得压到头部/记录区，也不得互相重叠（完全相同的偏移=合法共享）。
  const sorted = [...blocks].sort((left, right) => left.offset - right.offset || left.length - right.length);
  let previous: { offset: number; end: number; label: string } | null = null;
  for (const block of sorted) {
    if (block.offset < descriptorEnd) {
      defect(defects, "payload-overlaps-table", `${block.label} 载荷落进了头部/记录区`, block.offset);
    }
    const end = block.offset + block.length;
    if (previous && block.offset < previous.end && block.offset !== previous.offset) {
      defect(defects, "payload-overlap", `${block.label} 与 ${previous.label} 载荷重叠`, block.offset);
    }
    if (!previous || end > previous.end) previous = { offset: block.offset, end, label: block.label };
  }

  // 预览指针：真实样本里每个 normal 面都指向一块 326×326 indexed8；指针为 0 时手表会沿用
  // 上一个表的缓存缩略图（表现为「轮盘显示别的表的预览」）。
  const normalFaces = inspected.faces.filter((face) => !face.aod);
  if (normalFaces.length > 0 && inspected.previewOffset === 0) {
    defect(defects, "preview-missing", "normal 面没有预览块（文件头 +0x20 = 0，手表会沿用上一张表的缩略图）", 0x20);
  }
  // 新增（HoroSmith 2026-12-07，2.1.1 修订）：样式预览必须是 326×326 indexed8 缩略图。
  // 用户把背景大图设成预览图时，产物里的预览块会变成 1536×1152 / 807 KB —— 手表轮盘
  // 加载它同样要占内存，这正是 resource (14).bin 6 MB 的大部分来源。
  const previewSide = Math.min(
    Math.min(device.display.width, device.display.height),
    PREVIEW_SIDE,
  );
  if (inspected.previewOffset !== 0) {
    if (inspected.previewOffset + 12 > bytes.length) {
      defect(defects, "preview-out-of-range", "预览指针越界", 0x20);
    } else {
      const previewLength = readUint32(bytes, inspected.previewOffset + 8);
      checkImageBlock(
        { defects, offset: inspected.previewOffset, length: previewLength + 12, label: "预览块" },
        bytes,
      );
      const previewWidth = readUint16(bytes, inspected.previewOffset + 4);
      const previewHeight = readUint16(bytes, inspected.previewOffset + 6);
      if (bytes[inspected.previewOffset] !== 0x10) {
        defect(defects, "preview-format", `预览块格式 0x${bytes[inspected.previewOffset].toString(16)} 不是 indexed8(0x10)`, inspected.previewOffset);
      }
      if (previewWidth !== previewSide || previewHeight !== previewSide) {
        defect(
          defects,
          "preview-size",
          `预览块 ${previewWidth}×${previewHeight} ≠ ${previewSide}×${previewSide}（真实样本一律是这个尺寸）`,
          inspected.previewOffset,
        );
      }
    }
  }
  for (const [faceIndex, face] of inspected.faces.entries()) {
    if (face.aod) continue;
    if (face.previewOffset === 0) {
      defect(defects, "face-preview-missing", `面 ${faceIndex} 的预览指针为 0`, 0);
    } else if (face.previewOffset !== inspected.previewOffset && face.previewOffset + 12 <= bytes.length) {
      // 多普通样式面时每面各有一份预览（上游按面写），这里只要求指针落在文件内且块可解。
      const previewLength = readUint32(bytes, face.previewOffset + 8);
      checkImageBlock(
        { defects, offset: face.previewOffset, length: previewLength + 12, label: `面 ${faceIndex} 预览块` },
        bytes,
      );
      // 新增（2.1.1 修订）：每面的预览块也必须是 lib 尺寸的 indexed8，否则同样是「轮盘缩略图异常」。
      const facePreviewWidth = readUint16(bytes, face.previewOffset + 4);
      const facePreviewHeight = readUint16(bytes, face.previewOffset + 6);
      if (bytes[face.previewOffset] !== 0x10) {
        defect(defects, "face-preview-format", `面 ${faceIndex} 预览块不是 indexed8(0x10)`, face.previewOffset);
      }
      if (facePreviewWidth !== previewSide || facePreviewHeight !== previewSide) {
        defect(
          defects,
          "face-preview-size",
          `面 ${faceIndex} 预览块 ${facePreviewWidth}×${facePreviewHeight} ≠ ${previewSide}×${previewSide}`,
          face.previewOffset,
        );
      }
    }
  }
  return defects;
}
