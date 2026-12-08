/**
 * 新增测试（HoroSmith 2026-12-08，2.1.1 修复）：导入时「量尺寸 + 非 PNG 转 PNG」。
 *
 * 真机现场：素材页「从手机导入」一张 .jpg 后，属性面板显示「当前尺寸未知」。
 * 这里验证导入管线本身：JPG 会被转成 .png（表盘格式只认 PNG），PNG 内容不再重复编码，
 * 字体/文本等非图片原样保留，读不出尺寸时如实上报（不再静默的 0×0）。
 */
import { describe, expect, it } from "vitest";
import { importFilesToProject, prepareImportedAsset, type PreparedImportedAsset } from "./assetImport";
import { createBlankProject, type ProjectAsset } from "./model";
import type { RasterDecodeDeps } from "./imageImport";

const PNG_BYTES = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01);
const JPEG_BYTES = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46);

function fakeDeps(width = 600, height = 944): RasterDecodeDeps {
  return {
    decodeBitmap: async () => ({ width, height, close: () => undefined }),
    createCanvas: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        clearRect: () => undefined,
        drawImage: () => undefined,
        imageSmoothingEnabled: false,
        imageSmoothingQuality: "low",
      }),
      toBlob: (callback: (blob: Blob | null) => void) => callback(new Blob([PNG_BYTES as unknown as BlobPart], { type: "image/png" })),
    } as unknown as HTMLCanvasElement),
  };
}

function pick(name: string, bytes: Uint8Array, type: string): File {
  return new File([bytes as unknown as BlobPart], name, { type });
}

function assetFromFile(file: File): ProjectAsset {
  return { path: file.name, blob: file, url: `blob:${file.name}`, lastModified: file.lastModified };
}

describe("导入前准备素材", () => {
  it("JPG 转成 PNG：路径改 .png、尺寸可读", async () => {
    const prepared = await prepareImportedAsset(assetFromFile(pick("shot.jpg", JPEG_BYTES, "image/jpeg")), fakeDeps());
    expect(prepared.converted).toBe(true);
    expect(prepared.asset.path).toBe("shot.png");
    expect(prepared.asset.width).toBe(600);
    expect(prepared.asset.height).toBe(944);
    expect(prepared.asset.imageMetadataLoaded).toBe(true);
    expect(prepared.asset.blob.type).toBe("image/png");
    expect(prepared.dimensionMissing).toBeUndefined();
  });

  it("内容已经是 PNG（只是扩展名不对）时只改扩展名、不重编码", async () => {
    const prepared = await prepareImportedAsset(assetFromFile(pick("logo.jpeg", PNG_BYTES, "image/png")), fakeDeps(32, 32));
    expect(prepared.asset.path).toBe("logo.png");
    expect(prepared.converted).toBe(true);
    expect(prepared.asset.width).toBe(32);
  });

  it("本来就是 PNG：路径不变，只补尺寸", async () => {
    const prepared = await prepareImportedAsset(assetFromFile(pick("icon.png", PNG_BYTES, "image/png")), fakeDeps(48, 48));
    expect(prepared.asset.path).toBe("icon.png");
    expect(prepared.converted).toBe(false);
    expect(prepared.asset.width).toBe(48);
  });

  it("读不出尺寸时如实上报（不再静默给 0×0）", async () => {
    // 不注入解码实现：jsdom 没有 createImageBitmap，等同于真机上「文件损坏 / 内核不支持」
    const prepared = await prepareImportedAsset(assetFromFile(pick("broken.jpg", JPEG_BYTES, "image/jpeg")));
    expect(prepared.converted).toBe(false);
    expect(prepared.asset.path).toBe("broken.jpg");
    expect(prepared.dimensionMissing).toBe(true);
  });

  it("字体等非图片素材原样保留", async () => {
    const font = pick("MyFont.ttf", Uint8Array.of(0, 1, 0, 0), "font/ttf");
    const prepared = await prepareImportedAsset(assetFromFile(font));
    expect(prepared.converted).toBe(false);
    expect(prepared.asset.path).toBe("MyFont.ttf");
    expect(prepared.dimensionMissing).toBeUndefined();
  });
});

describe("批量导入结果", () => {
  it("实战场景：导入 Download 里的 jpg（工程里没有同名 png）", async () => {
    const project = createBlankProject("O62");
    const file = pick("e101debb51d420c0e110d7e1eaf89d38_7124742211588461051.jpg", JPEG_BYTES, "image/jpeg");
    const result = await importFilesToProject({ project, files: [file], decodeDeps: fakeDeps() });
    expect(result.paths).toEqual(["e101debb51d420c0e110d7e1eaf89d38_7124742211588461051.png"]);
    expect(result.convertedPaths).toHaveLength(1);
    expect(result.assets[result.paths[0]!]?.width).toBe(600);
    expect(result.dimensionMissing).toEqual([]);
  });

  it("同名 PNG 已存在时自动避让成 _2，不会覆盖别人的素材", async () => {
    const project = createBlankProject("O62");
    project.assets["logo.png"] = { path: "logo.png", blob: new Blob(["x"], { type: "image/png" }), url: "blob:logo", width: 10, height: 10 };
    const result = await importFilesToProject({
      project,
      files: [pick("logo.jpg", JPEG_BYTES, "image/jpeg")],
      decodeDeps: fakeDeps(),
    });
    expect(result.paths).toEqual(["logo_2.png"]);
    expect(result.assets["logo.png"]?.url).toBe("blob:logo");
  });

  it("超大图等比缩小，并在结果里给出原尺寸", async () => {
    const project = createBlankProject("O62");
    const result = await importFilesToProject({
      project,
      files: [pick("huge.jpg", JPEG_BYTES, "image/jpeg")],
      decodeDeps: fakeDeps(5000, 3000),
    });
    expect(result.downscaled).toHaveLength(1);
    expect(result.downscaled[0]?.sourceWidth).toBe(5000);
    expect(result.downscaled[0]?.width).toBe(4096);
    expect(result.assets[result.paths[0]!]?.width).toBe(4096);
  });

  it("解不出的图片：保留原文件并标记尺寸缺失", async () => {
    const project = createBlankProject("O62");
    const result = await importFilesToProject({ project, files: [pick("bad.jpg", JPEG_BYTES, "image/jpeg")] });
    expect(result.paths).toEqual(["bad.jpg"]);
    expect(result.convertedPaths).toEqual([]);
    expect(result.dimensionMissing).toEqual(["bad.jpg"]);
  });

  it("混合导入：PNG / JPG / 字体各走各的", async () => {
    const project = createBlankProject("O62");
    const result = await importFilesToProject({
      project,
      files: [
        pick("icon.png", PNG_BYTES, "image/png"),
        pick("photo.jpg", JPEG_BYTES, "image/jpeg"),
        pick("font.ttf", Uint8Array.of(0, 1, 0, 0), "font/ttf"),
      ],
      folder: "art",
      decodeDeps: fakeDeps(),
    });
    expect(result.paths).toEqual(["art/icon.png", "art/photo.png", "art/font.ttf"]);
    expect(result.convertedPaths).toEqual(["art/photo.png"]);
  });
});

describe("准备结果类型", () => {
  it("PreparedImportedAsset 字段语义（converted / dimensionMissing 互不影响）", () => {
    const sample: PreparedImportedAsset = { asset: { path: "a.png", blob: new Blob(), url: "blob:a" }, converted: false };
    expect(sample.converted).toBe(false);
    expect(sample.dimensionMissing).toBeUndefined();
  });
});
