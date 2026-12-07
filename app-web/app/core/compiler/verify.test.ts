/**
 * 新增（HoroSmith 2026-12-09，2.0.0-dev.12）：产物自检的回归用例。
 * 覆盖：正常产物 0 缺陷、RLE 流被改坏能查出、预览指针为 0 能查出、解码器与编码器互逆。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getDeviceDefinition } from "../../device-definition";
import { compileWatchface, createCompileInput } from "./index";
import { imageEncodingInternals } from "./image";
import { decodeRleStream, verifyWatchfaceBin } from "./verify";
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
    "bg.png": [464, 464], "preview-1.png": [464, 464], "preview-2.png": [464, 464],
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

describe("产物自检（独立解码器）", () => {
  it("示例工程产物：0 缺陷", async () => {
    const bytes = await compileDemo();
    const defects = verifyWatchfaceBin(bytes, getDeviceDefinition("O62"));
    expect(defects.map((entry) => `${entry.code}: ${entry.message}`)).toEqual([]);
  });

  it("RLE 流被改坏后能查出（设备上就是越界读写）", async () => {
    const bytes = await compileDemo();
    const copy = bytes.slice();
    // 找到第一个压缩块，把流首字节改成 0xFF（字面量 127 个像素）让解压长度溢出
    let target = -1;
    for (let offset = 0xA8; offset < copy.length - 8; offset += 1) {
      if (copy[offset] === 0xe0 && copy[offset + 1] === 0x21 && copy[offset + 2] === 0xa5 && copy[offset + 3] === 0x5a) {
        target = offset + 8;
        break;
      }
    }
    expect(target).toBeGreaterThan(0);
    copy[target] = 0xff;
    const defects = verifyWatchfaceBin(copy, getDeviceDefinition("O62"));
    expect(defects.some((entry) => entry.code.startsWith("image-rle") || entry.code.startsWith("array-frame-rle"))).toBe(true);
  });

  it("预览指针为 0 能查出（手表会显示上一张表的缩略图）", async () => {
    const bytes = await compileDemo();
    const copy = bytes.slice();
    copy[0x20] = 0;
    copy[0x21] = 0;
    copy[0x22] = 0;
    copy[0x23] = 0;
    const defects = verifyWatchfaceBin(copy, getDeviceDefinition("O62"));
    expect(defects.some((entry) => entry.code === "preview-missing")).toBe(true);
  });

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
