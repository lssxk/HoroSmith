/**
 * 新增（HoroSmith 2026-12-09，2.0.0-dev.12）：产物自检的回归用例。
 * 覆盖：正常产物 0 缺陷、RLE 流被改坏能查出、预览指针为 0 能查出、解码器与编码器互逆。
 */
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { getDeviceDefinition } from "../../device-definition";
import { compileWatchface, createCompileInput } from "./index";
import { imageEncodingInternals } from "./image";
import { decodeRleStream, verifyWatchfaceBin } from "./verify";
import { inspectWatchfaceBin } from "./inspector";
import { parseManifest } from "../xml";
import type { ProjectAsset, WatchfaceProject } from "../model";

function asset(path: string, png: Uint8Array, width: number, height: number): ProjectAsset {
  return {
    path,
    blob: new Blob([png as unknown as BlobPart], { type: "image/png" }),
    url: "",
    width,
    height,
    imageMetadataLoaded: true,
    lastModified: 1,
  };
}

/** 与 App 的导入路径一致：读 public/demo 的 manifest + 素材。 */
export function loadDemoProject(): WatchfaceProject {
  const dir = "public/demo";
  const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8")) as string[];
  const dimensions: Record<string, [number, number]> = {
    "bg.png": [464, 464], "preview-1.png": [326, 326], "preview-2.png": [326, 326],
    "pointer.png": [10, 160], "arc.png": [72, 72], "line.png": [72, 72],
  };
  for (let i = 0; i < 12; i += 1) dimensions[`digit_${String(i).padStart(2, "0")}.png`] = [24, 40];
  const assets: Record<string, ProjectAsset> = {};
  for (const name of index) {
    const bytes = new Uint8Array(readFileSync(`${dir}/resources/${name}`));
    const [width, height] = dimensions[name] ?? [0, 0];
    assets[name] = asset(name, bytes, width, height);
  }
  const result = parseManifest(readFileSync(`${dir}/manifest.xml`, "utf8"), "O62", assets);
  if (!result.project) throw new Error(result.diagnostics.map((entry) => entry.message).join("; "));
  return result.project;
}

async function compileDemo(): Promise<Uint8Array> {
  const project = loadDemoProject();
  const result = await compileWatchface(createCompileInput(project), { device: getDeviceDefinition("O62") });
  return result.bytes;
}

/** 新增（2.1.1 修订）：生成一张纯色 RGBA PNG（用于构造「超出画布」的图片回归用例）。 */
function solidPng(width: number, height: number, rgba: [number, number, number, number]): Uint8Array {
  const row = new Uint8Array(width * 4 + 1);
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 4] = rgba[0];
    row[2 + x * 4] = rgba[1];
    row[3 + x * 4] = rgba[2];
    row[4 + x * 4] = rgba[3];
  }
  const raw = new Uint8Array(row.length * height);
  for (let y = 0; y < height; y += 1) raw.set(row, y * row.length);
  const idat = deflateSync(raw);
  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      table[index] = value >>> 0;
    }
    return table;
  })();
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (tag: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const put32 = (target: Uint8Array, offset: number, value: number) => {
      target[offset] = (value >>> 24) & 0xff;
      target[offset + 1] = (value >>> 16) & 0xff;
      target[offset + 2] = (value >>> 8) & 0xff;
      target[offset + 3] = value & 0xff;
    };
    put32(out, 0, data.length);
    out.set(new TextEncoder().encode(tag), 4);
    out.set(data, 8);
    const crc = crc32(out.subarray(4, 8 + data.length));
    put32(out, 8 + data.length, crc);
    return out;
  };
  const ihdr = new Uint8Array(13);
  const put32 = (target: Uint8Array, offset: number, value: number) => {
    target[offset] = (value >>> 24) & 0xff;
    target[offset + 1] = (value >>> 16) & 0xff;
    target[offset + 2] = (value >>> 8) & 0xff;
    target[offset + 3] = value & 0xff;
  };
  put32(ihdr, 0, width);
  put32(ihdr, 4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", ihdr),
    ...chunk("IDAT", new Uint8Array(idat)),
    ...chunk("IEND", new Uint8Array()),
  ]);
}

describe("产物自检（独立解码器）", () => {
  it("示例工程产物：0 缺陷", async () => {
    const bytes = await compileDemo();
    const defects = verifyWatchfaceBin(bytes, getDeviceDefinition("O62"));
    expect(defects.map((entry) => `${entry.code}: ${entry.message}`)).toEqual([]);
  }, 60_000);

  it("RLE 流被改坏后能查出（设备上就是越界读写）", async () => {
    const bytes = await compileDemo();
    const copy = bytes.slice();
    // 修改（2026-12-07，2.1.1 修订）：改成按记录表定位真正的压缩图块，再把流首字节写成
    // 「重复 127 个像素」——解压长度必然短于声明值，设备上就是越界读。
    // （旧写法靠扫 magic 字节，换量化器后首个命中不一定是压缩流，误报/漏报都可能。）
    const inspected = inspectWatchfaceBin(bytes, getDeviceDefinition("O62"));
    let target = -1;
    for (const face of inspected.faces) {
      for (const table of face.tables) {
        for (const descriptor of table.descriptors) {
          if (descriptor.type !== 2 && descriptor.type !== 3) continue;
          const offset = descriptor.type === 2
            ? descriptor.offset + 12
            : descriptor.offset + 12 + bytes[descriptor.offset + 1]! * 4;
          if (copy[offset] === 0xe0 && copy[offset + 1] === 0x21 && copy[offset + 2] === 0xa5 && copy[offset + 3] === 0x5a) {
            target = offset + 8;
            break;
          }
        }
        if (target > 0) break;
      }
      if (target > 0) break;
    }
    expect(target).toBeGreaterThan(0);
    copy[target] = 0x7f;
    const defects = verifyWatchfaceBin(copy, getDeviceDefinition("O62"));
    expect(
      defects.some((entry) => entry.code.startsWith("image-rle") || entry.code.startsWith("array-frame-rle")),
    ).toBe(true);
  }, 60_000);

  it("新增（2.1.1 修订）：比画布还大的图片会被拦下（真机就是内存不够 → 无限重启）", async () => {
    const project = loadDemoProject();
    // 把背景换成 1536×1152 的巨图（真机 resource (14).bin 的现场）
    const bigBytes = solidPng(1536, 1152, [255, 120, 40, 255]);
    project.assets["bg.png"] = asset("bg.png", bigBytes, 1536, 1152);
    const bg = project.resources.find((resource) => resource.type === "Image" && resource.attrs.name === "bg");
    if (bg) bg.attrs.format = "RGBA32";
    const result = await compileWatchface(createCompileInput(project), { device: getDeviceDefinition("O62") });
    const defects = verifyWatchfaceBin(result.bytes, getDeviceDefinition("O62"));
    expect(
      defects.some((entry) => entry.code === "image-exceeds-canvas" || entry.code === "array-exceeds-canvas"),
    ).toBe(true);
  }, 120_000);

  it("预览指针为 0 能查出（手表会显示上一张表的缩略图）", async () => {
    const bytes = await compileDemo();
    const copy = bytes.slice();
    copy[0x20] = 0;
    copy[0x21] = 0;
    copy[0x22] = 0;
    copy[0x23] = 0;
    const defects = verifyWatchfaceBin(copy, getDeviceDefinition("O62"));
    expect(defects.some((entry) => entry.code === "preview-missing")).toBe(true);
  }, 60_000);

  it("像素级 RLE 编码 → 解码互逆；截断的流返回 null", () => {
    const raw = new Uint8Array(64 * 4);
    for (let pixel = 0; pixel < 64; pixel += 1) {
      raw[pixel * 4] = pixel % 7;
      raw[pixel * 4 + 1] = pixel % 3;
      raw[pixel * 4 + 2] = 200 - (pixel % 5);
      raw[pixel * 4 + 3] = 255;
    }
    const encoded = imageEncodingInternals.encodePixelRuns(raw, 4);
    const decoded = decodeRleStream(encoded, 4, raw.length);
    expect(decoded).not.toBeNull();
    expect(Array.from(decoded!.bytes)).toEqual(Array.from(raw));
    expect(decoded!.consumed).toBe(encoded.length);

    const truncated = encoded.subarray(0, encoded.length - 2);
    expect(decodeRleStream(truncated, 4, raw.length)).toBeNull();
  });
});
