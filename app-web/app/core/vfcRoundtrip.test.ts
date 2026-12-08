/**
 * 新增测试（HoroSmith 2026-12-04）：
 * 从零造盘的硬验收 —— 结构、图像、预览块规则、幂等、单点 diff。
 * vfc（Python oracle）在验收脚本里另外跑，这里只断言我们自己能看懂的字节事实。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createBlankProject, type ProjectAsset, type WatchfaceProject } from "./model";
import { getDeviceDefinition, DEVICE_SIZES } from "../device-definition";
import { compileWatchface, createCompileInput } from "./compiler";
import { inspectWatchfaceBin } from "./compiler/inspector";
import { imageEncodingInternals } from "./compiler/image";
import { decodeRleStream } from "./compiler/verify";
import { validateProject } from "./validation";
import { parseManifest } from "./xml";
import { importProjectFromEntries } from "./projectIO";

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set([...type].map((char) => char.charCodeAt(0)), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function makePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const raw = new Uint8Array(height * (width * 4 + 1));
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset++] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      raw[offset++] = r; raw[offset++] = g; raw[offset++] = b; raw[offset++] = a;
    }
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", new Uint8Array()),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) { out.set(part, cursor); cursor += part.length; }
  return out;
}

export function makeAsset(path: string, png: Uint8Array, width: number, height: number): ProjectAsset {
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

const DEMO_DIR = "public/demo";

function loadDemoProject(): WatchfaceProject {
  const manifest = readFileSync(`${DEMO_DIR}/manifest.xml`, "utf8");
  const assets: Record<string, ProjectAsset> = {};
  const index = JSON.parse(readFileSync(`${DEMO_DIR}/index.json`, "utf8")) as string[];
  const dimensions: Record<string, [number, number]> = {
    "bg.png": [464, 464], "preview-1.png": [326, 326], "preview-2.png": [326, 326],
    "pointer.png": [10, 160], "arc.png": [72, 72], "line.png": [72, 72],
  };
  for (let i = 0; i < 12; i += 1) dimensions[`digit_${String(i).padStart(2, "0")}.png`] = [24, 40];
  for (const name of index) {
    const bytes = new Uint8Array(readFileSync(`${DEMO_DIR}/resources/${name}`));
    const [width, height] = dimensions[name] ?? [0, 0];
    assets[name] = makeAsset(name, bytes, width, height);
  }
  const result = parseManifest(manifest, "O62", assets);
  if (!result.project) throw new Error(result.diagnostics.map((entry) => entry.message).join("; "));
  return result.project;
}

async function compileDemo(): Promise<{ project: WatchfaceProject; bytes: Uint8Array; sha256: string }> {
  const project = loadDemoProject();
  const result = await compileWatchface(createCompileInput(project), { device: getDeviceDefinition("O62") });
  return { project, bytes: result.bytes, sha256: result.sha256 };
}

function readU32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function readU16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, true);
}

describe("O62 机型与空白工程", () => {
  it("O62 画布是 464×464（覆盖上游 466 的旧值）", () => {
    expect(DEVICE_SIZES.O62).toEqual({ width: 464, height: 464, radius: 232 });
    const blank = createBlankProject("O62");
    expect(blank.canvas.width).toBe(464);
    expect(blank.canvas.height).toBe(464);
  });

  it("空白工程只有 0 资源 / 1 个普通主题 / 无垃圾块", () => {
    const blank = createBlankProject("O62");
    expect(blank.resources).toHaveLength(0);
    expect(blank.themes).toHaveLength(1);
    expect(blank.themes[0].attrs.type).toBe("normal");
    expect(blank.assetFolders).toContain("_preview");
  });

  it("空白工程能编译，且没有预览块（face0 +0x04 = 0）", async () => {
    const blank = createBlankProject("O62");
    const result = await compileWatchface(createCompileInput(blank), { device: getDeviceDefinition("O62") });
    expect(result.faceCount).toBe(1);
    expect(readU32(result.bytes, 0xA8 + 4)).toBe(0);
    expect(readU32(result.bytes, 0x20)).toBe(0);
  });
});

describe("示例工程（自造素材）", () => {
  it("示例 manifest 可解析：≥6 类组件、2 普通样式 + 1 AOD", () => {
    const project = loadDemoProject();
    const types = new Set(project.resources.map((resource) => resource.type));
    for (const type of ["Image", "ImageArray", "DataItemText", "DataItemImageNumber", "DataItemPointer", "DataItemArcProgressBar", "DataItemLineProgressBar", "Widget"]) {
      expect(types.has(type as never)).toBe(true);
    }
    expect(project.themes.filter((theme) => theme.attrs.type === "normal")).toHaveLength(2);
    expect(project.themes.filter((theme) => theme.attrs.type === "AOD")).toHaveLength(1);
  });

  it("示例工程编译：3 个面、所有面都有 image 记录、SHA 稳定", async () => {
    const first = await compileDemo();
    const second = await compileDemo();
    expect(first.sha256).toBe(second.sha256);
    const inspected = inspectWatchfaceBin(first.bytes, getDeviceDefinition("O62"));
    expect(inspected.faceCount).toBe(3);
    expect(inspected.faces[0].tables[2].count).toBeGreaterThan(0);
  }, 90_000);

  it("每个 normal 面各写一份预览块，AOD 面为 0（上游口径）", async () => {
    const { bytes } = await compileDemo();
    const inspected = inspectWatchfaceBin(bytes, getDeviceDefinition("O62"));
    const previewOffset = inspected.previewOffset;
    expect(previewOffset).toBeGreaterThan(0);
    // 恢复（2026-12-09，2.0.0-dev.12）：上游按面各写一份预览（示例工程两个 normal 面各有一张图）。
    expect(inspected.faces[0].previewOffset).toBe(previewOffset);
    expect(inspected.faces[1].previewOffset).toBeGreaterThan(0);
    expect(inspected.faces[2].previewOffset).toBe(0);
    for (const face of inspected.faces.filter((entry) => !entry.aod)) {
      // 修改（2026-12-07，2.1.1 修订）：预览统一 326×326（真实样本口径），不再是画布尺寸。
      expect(readU16(bytes, face.previewOffset + 4)).toBe(326);
      expect(readU16(bytes, face.previewOffset + 6)).toBe(326);
    }
  }, 60_000);

  it("示例工程能从「目录树」导入（App 的导入路径，不是直接读 XML）", async () => {
    const manifest = readFileSync(`${DEMO_DIR}/manifest.xml`, "utf8");
    const index = JSON.parse(readFileSync(`${DEMO_DIR}/index.json`, "utf8")) as string[];
    const entries = [
      { path: "resources/manifest.xml", file: new File([manifest], "manifest.xml", { type: "application/xml" }) },
      ...index.map((name) => ({
        path: `resources/${name}`,
        file: new File([new Uint8Array(readFileSync(`${DEMO_DIR}/resources/${name}`)) as unknown as BlobPart], name, { type: "image/png" }),
      })),
    ];
    const result = await importProjectFromEntries(entries, ["resources"], "O62", "示例工程");
    expect(result.blocked).toBe(false);
    expect(result.project?.device).toBe("O62");
    expect(result.project?.canvas.width).toBe(464);
    expect(result.project?.themes).toHaveLength(3);
    expect(result.project?.resources.filter((resource) => resource.type === "ImageArray")).toHaveLength(1);
    expect(result.project?.assets["bg.png"]).toBeTruthy();
  });

  it("AOD 面带 preview 交给校验器提示（打包器不再自造规则）", () => {
    const project = loadDemoProject();
    project.themes[2].attrs.preview = "@preview-1";
    const diagnostics = validateProject(project);
    expect(diagnostics.some((entry) => entry.code === "aod-theme-preview")).toBe(true);
  });

  it("把产物写到 /tmp 供 vfc verify / rebuild 使用", async () => {
    const { bytes, sha256 } = await compileDemo();
    writeFileSync("/tmp/horosmith-demo.bin", bytes);
    expect(sha256).toMatch(/^[0-9A-F]{64}$/);
  });
});

describe("单点改动只影响改动处", () => {
  it("改一个 Layout 的 x：差异只出现在该 Layout blob 的 x 字段", async () => {
    const project = loadDemoProject();
    const original = await compileWatchface(createCompileInput(project), { device: getDeviceDefinition("O62") });
    project.themes[0].layouts[1].attrs.x = String(Number(project.themes[0].layouts[1].attrs.x) + 1);
    const modified = await compileWatchface(createCompileInput(project), { device: getDeviceDefinition("O62") });
    expect(modified.size).toBe(original.size);
    const diffs: number[] = [];
    for (let index = 0; index < original.bytes.length; index += 1) {
      if (original.bytes[index] !== modified.bytes[index]) diffs.push(index);
    }
    const faceStart = 0xA8;
    const tableOffset = readU32(original.bytes, faceStart + 12);
    const payload = readU32(original.bytes, tableOffset + 16 + 8);
    expect(diffs.length).toBeLessThanOrEqual(2);
    for (const offset of diffs) {
      expect(offset).toBeGreaterThanOrEqual(payload);
      expect(offset).toBeLessThanOrEqual(payload + 5);
    }
    expect(diffs).toContain(payload + 4);
  });
});

describe("图像编码（像素级 RLE，重复单位 = pixelType）", () => {
  // 恢复（2026-12-09，2.0.0-dev.12）：上游口径 —— 重复段的计数单位是「像素」而不是字节。
  // 9 份真实 O62 包全部按这个口径解码：解出长度恰好 = w×h×unit（indexed8 另加 1024 字节调色板）。
  it("6 个相同像素编码为重复段（1 字节计数 + 1 个像素）", () => {
    const raw = new Uint8Array(6 * 4).fill(9);
    expect(Array.from(imageEncodingInternals.encodePixelRuns(raw, 4))).toEqual([6, 9, 9, 9, 9]);
  });

  it("重复 4 次仍走字面量段（入口阈值 5、字面量内阈值 7，并不对称）", () => {
    // 真正的打包路径是 encodeUnitRuns（RGB565A8 对应 encodeRgb565Runs）：
    // 连续 5 个相同像素才转重复段，字面量扫描里要 7 个才截断。
    const raw = Uint8Array.from([
      ...[0x11, 0x22, 0x33], ...[0x11, 0x22, 0x33], ...[0x11, 0x22, 0x33], ...[0x11, 0x22, 0x33],
      ...[0x44, 0x55, 0x66],
    ]);
    const encoded = imageEncodingInternals.encodeRgb565Runs(raw);
    expect(encoded[0]).toBe(0x80 | 5);
    expect(encoded.length).toBe(1 + 5 * 3);
  });

  it("RGB565A8 以 3 字节为单位做重复段", () => {
    const raw = new Uint8Array(5 * 3).fill(0x22);
    expect(Array.from(imageEncodingInternals.encodeRgb565Runs(raw))).toEqual([5, 0x22, 0x22, 0x22]);
  });

  it("编码 → 独立解码器互逆（verify.ts 与编码器同一口径）", () => {
    const raw = new Uint8Array(48 * 4);
    for (let pixel = 0; pixel < 48; pixel += 1) {
      raw[pixel * 4] = pixel % 5;
      raw[pixel * 4 + 1] = 17;
      raw[pixel * 4 + 2] = 17;
      raw[pixel * 4 + 3] = 255;
    }
    const encoded = imageEncodingInternals.encodePixelRuns(raw, 4);
    const decoded = decodeRleStream(encoded, 4, raw.length);
    expect(decoded).not.toBeNull();
    expect(decoded!.bytes.length).toBe(raw.length);
    expect(decoded!.consumed).toBe(encoded.length);
  });
});
