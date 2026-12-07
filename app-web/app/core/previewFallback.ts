/**
 * 新增（HoroSmith 2026-12-09，2.0.0-dev.12）：预览块兜底。
 *
 * 为什么需要：实测样本里每个 normal 面都带一块 326×326 的 indexed8 预览图。如果出包时
 * 预览指针为 0，手表的轮盘不会显示空白，而是**沿用上一个表的缓存缩略图**（用户实测：
 * 装完新表，轮盘显示的是上一个/上上个表的预览）。所以「预览图生成失败」不能像以前那样
 * 只记一条 warning 就继续出包。
 *
 * 本模块用纯 JS 生成一张纯色 PNG（不依赖 canvas；canvas 恰好就是预览图生成失败时最可能
 * 挂掉的一环），保证产物一定有可解的预览块。
 */

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

let crcTable: Uint32Array | undefined;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb8_8320 ^ (value >>> 1) : value >>> 1;
    crcTable[index] = value >>> 0;
  }
  return crcTable;
}

function crc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let value = 0xffff_ffff;
  for (const byte of bytes) value = table[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffff_ffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set([...type].map((char) => char.charCodeAt(0)), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** 解析 `#rgb` / `#rrggbb`；解析不了按黑色处理（表盘 bgColor 的缺省值也是黑）。 */
export function parseCssColor(value: string | undefined): [number, number, number] {
  const text = (value ?? "").trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short) {
    return [
      Number.parseInt(short[1] + short[1], 16),
      Number.parseInt(short[2] + short[2], 16),
      Number.parseInt(short[3] + short[3], 16),
    ];
  }
  const full = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text);
  if (full) {
    return [Number.parseInt(full[1], 16), Number.parseInt(full[2], 16), Number.parseInt(full[3], 16)];
  }
  return [0, 0, 0];
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  // jsdom 的 Blob 没有 stream()，直接自己造一个 ReadableStream（与 compiler/png.ts 的 inflate 对称）。
  const source = bytes.slice();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(source);
      controller.close();
    },
  }).pipeThrough(new CompressionStream("deflate") as unknown as TransformStream<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * 生成一张纯色 PNG（8-bit RGB，无 alpha）。给「预览图生成失败」的兜底用：
 * 纯色比错误缩略图正确，而且一定解得开。
 */
export async function solidColorPng(width: number, height: number, color: string): Promise<Blob> {
  const safeWidth = Math.max(1, Math.round(width));
  const safeHeight = Math.max(1, Math.round(height));
  const [red, green, blue] = parseCssColor(color);
  const rowLength = 1 + safeWidth * 3;
  const raw = new Uint8Array(safeHeight * rowLength);
  for (let y = 0; y < safeHeight; y += 1) {
    const offset = y * rowLength;
    raw[offset] = 0;
    for (let x = 0; x < safeWidth; x += 1) {
      const pixel = offset + 1 + x * 3;
      raw[pixel] = red;
      raw[pixel + 1] = green;
      raw[pixel + 2] = blue;
    }
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, safeWidth);
  view.setUint32(4, safeHeight);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const parts = [
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", await deflate(raw)),
    chunk("IEND", new Uint8Array()),
  ];
  return new Blob(parts as unknown as BlobPart[], { type: "image/png" });
}
