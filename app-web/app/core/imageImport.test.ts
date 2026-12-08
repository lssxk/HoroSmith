/**
 * 新增测试（HoroSmith 2026-12-08，2.1.1 修复）：位图尺寸测量与「非 PNG → PNG」转码。
 *
 * 真机现场：从 Download 导入一张 600×944 的 .jpg（截图）后，属性面板显示「当前尺寸未知」、
 * 点缩放报「像素尺寸未知，无法缩放」。根因是旧 `imageMetadata` 只给 `.png` 量尺寸。
 * jsdom 没有 canvas / createImageBitmap，所以这里用注入的假实现验证转码逻辑本身。
 */
import { describe, expect, it, vi } from "vitest";
import {
  MAX_RASTER_SIDE,
  convertRasterAssetToPng,
  decodeRasterSize,
  isPngBlob,
  isRasterImagePath,
  pngPathFor,
  rasterToPng,
  uniquePngPath,
  type RasterDecodeDeps,
} from "./imageImport";

const PNG_BYTES = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01);
const JPEG_BYTES = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46);

function pngBlob(): Blob {
  return new Blob([PNG_BYTES as unknown as BlobPart], { type: "image/png" });
}

function jpegBlob(): Blob {
  return new Blob([JPEG_BYTES as unknown as BlobPart], { type: "image/jpeg" });
}

/** 假位图 + 假画布：记录 drawImage 的目标尺寸，toBlob 回一张「PNG」。 */
function fakeRaster(width: number, height: number): {
  deps: RasterDecodeDeps;
  drawn: Array<{ width: number; height: number }>;
  canvasCount: () => number;
} {
  const drawn: Array<{ width: number; height: number }> = [];
  let canvases = 0;
  const deps: RasterDecodeDeps = {
    decodeBitmap: async () => ({
      width,
      height,
      close: () => undefined,
    }),
    createCanvas: () => {
      canvases += 1;
      const context = {
        clearRect: () => undefined,
        drawImage: (_image: unknown, _x: number, _y: number, w: number, h: number) => {
          drawn.push({ width: w, height: h });
        },
        imageSmoothingEnabled: false,
        imageSmoothingQuality: "low",
      };
      return {
        width: 0,
        height: 0,
        getContext: () => context,
        toBlob: (callback: (blob: Blob | null) => void) => callback(pngBlob()),
      } as unknown as HTMLCanvasElement;
    },
  };
  return { deps, drawn, canvasCount: () => canvases };
}

describe("位图路径与命名", () => {
  it("认得的位图扩展名：PNG / JPG / JPEG / WebP / GIF / BMP；字体与脚本不算", () => {
    for (const path of ["a.png", "b.JPG", "c.jpeg", "d.webp", "e.gif", "f.BMP"]) {
      expect(isRasterImagePath(path)).toBe(true);
    }
    for (const path of ["font.ttf", "font.otf", "script.lua", "data.bin", "notes.txt"]) {
      expect(isRasterImagePath(path)).toBe(false);
    }
  });

  it("转码后的路径统一成 .png（保留目录与文件名主干）", () => {
    expect(pngPathFor("art/logo.JPG")).toBe("art/logo.png");
    expect(pngPathFor("shot.jpeg")).toBe("shot.png");
    expect(pngPathFor("art/logo.png")).toBe("art/logo.png");
    // 没有扩展名：直接补 .png
    expect(pngPathFor("art/pic")).toBe("art/pic.png");
    // 目录名里有小数点不能被当成扩展名
    expect(pngPathFor("v1.2/photo.webp")).toBe("v1.2/photo.png");
  });

  it("重名时依次避让 _2 / _3", () => {
    expect(uniquePngPath(new Set(), "art/logo.jpg")).toBe("art/logo.png");
    expect(uniquePngPath(new Set(["art/logo.png"]), "art/logo.jpg")).toBe("art/logo_2.png");
    expect(uniquePngPath(new Set(["art/logo.png", "art/logo_2.png"]), "art/logo.jpg")).toBe("art/logo_3.png");
  });

  it("按文件头判断 PNG（扩展名可能是假的）", async () => {
    expect(await isPngBlob(pngBlob())).toBe(true);
    expect(await isPngBlob(jpegBlob())).toBe(false);
    expect(await isPngBlob(new Blob([]))).toBe(false);
  });
});

describe("尺寸测量与 PNG 转码", () => {
  it("量得出尺寸（JPG 也能量，这正是真机报错的根因）", async () => {
    const fake = fakeRaster(600, 944);
    expect(await decodeRasterSize(jpegBlob(), fake.deps)).toEqual({ width: 600, height: 944 });
  });

  it("坏图 / 解码失败返回 null，不抛错", async () => {
    const broken: RasterDecodeDeps = {
      decodeBitmap: async () => {
        throw new Error("bad image");
      },
    };
    expect(await decodeRasterSize(jpegBlob(), broken)).toBeNull();
    expect(await rasterToPng(jpegBlob(), broken)).toBeNull();
  });

  it("没有 createImageBitmap（老内核 / jsdom）时返回 null，不假装成功", async () => {
    expect(typeof createImageBitmap).toBe("undefined");
    expect(await decodeRasterSize(jpegBlob())).toBeNull();
    expect(await rasterToPng(jpegBlob())).toBeNull();
  });

  it("按原像素转成 PNG（600×944 不缩小）", async () => {
    const fake = fakeRaster(600, 944);
    const result = await rasterToPng(jpegBlob(), fake.deps);
    expect(result).not.toBeNull();
    expect(result?.width).toBe(600);
    expect(result?.height).toBe(944);
    expect(result?.sourceWidth).toBe(600);
    expect(result?.scaled).toBe(false);
    expect(result?.blob.type).toBe("image/png");
    expect(fake.drawn).toEqual([{ width: 600, height: 944 }]);
  });

  it(`超过 ${MAX_RASTER_SIDE}px 的巨图等比缩到上限内，并标记 scaled`, async () => {
    const fake = fakeRaster(5000, 3000);
    const result = await rasterToPng(jpegBlob(), fake.deps);
    expect(result?.sourceWidth).toBe(5000);
    expect(result?.width).toBe(MAX_RASTER_SIDE);
    expect(result?.height).toBe(2458); // 3000 * (4096/5000) ≈ 2457.6 → 2458
    expect(result?.scaled).toBe(true);
  });

  it("画布不可用时返回 null（不生成 0×0 坏图）", async () => {
    const deps: RasterDecodeDeps = {
      decodeBitmap: async () => ({ width: 10, height: 10 }),
      createCanvas: () => null,
    };
    expect(await rasterToPng(jpegBlob(), deps)).toBeNull();
  });

  it("素材对象转码后路径/尺寸/字节都换成 PNG", async () => {
    const fake = fakeRaster(320, 240);
    const converted = await convertRasterAssetToPng(
      { path: "shot.jpg", blob: jpegBlob(), url: "blob:jpg", width: undefined, height: undefined },
      fake.deps,
    );
    expect(converted?.asset.path).toBe("shot.png");
    expect(converted?.asset.width).toBe(320);
    expect(converted?.asset.height).toBe(240);
    expect(converted?.asset.imageMetadataLoaded).toBe(true);
    expect(converted?.asset.blob.type).toBe("image/png");
    expect(converted?.downscaled).toBeUndefined();
  });

  it("重编码失败时不返回素材（调用方保留原文件）", async () => {
    const deps: RasterDecodeDeps = {
      decodeBitmap: async () => ({ width: 10, height: 10 }),
      createCanvas: () => ({
        width: 0,
        height: 0,
        getContext: () => null,
        toBlob: () => undefined,
      } as unknown as HTMLCanvasElement),
    };
    expect(await convertRasterAssetToPng(
      { path: "shot.png", blob: pngBlob(), url: "blob:png" },
      deps,
    )).toBeNull();
  });
});

describe("URL 生成", () => {
  it("转码结果使用新的 object URL（不复用 jpg 的旧地址）", async () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const fake = fakeRaster(64, 64);
    const converted = await convertRasterAssetToPng(
      { path: "a.jpg", blob: jpegBlob(), url: "blob:old" },
      fake.deps,
    );
    expect(converted?.asset.url).not.toBe("blob:old");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    createObjectURL.mockRestore();
  });
});
