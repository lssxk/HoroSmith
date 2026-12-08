/**
 * 新增测试（HoroSmith 2026-12-06，dev.7）：导出前的自动修复。
 *
 * 对应用户报的 12 条错误：supportRecolor（设备不支持但值等于默认）、
 * ImageArray 尺寸不一致、Layout 引用 Translation、Translation/Slot 空壳。
 */
import { describe, expect, it } from "vitest";
import {
  PLACEHOLDER_IMAGE_PATH,
  LAYOUT_REFERENCE_TYPES,
  repairProject,
  uniformCellSize,
} from "./projectRepair";
import { validateProject } from "./validation";
import { createBlankProject, type ProjectAsset, type WatchfaceProject, type WatchfaceResource } from "./model";

function asset(path: string, width: number, height: number): ProjectAsset {
  return { path, blob: new Blob([new Uint8Array()], { type: "image/png" }), url: `blob:${path}`, width, height };
}

function errorCodes(project: WatchfaceProject): string[] {
  return validateProject(project).filter((entry) => entry.severity === "error").map((entry) => entry.code);
}

function imageResource(name: string, src: string): WatchfaceResource {
  return {
    id: `image-${name}`,
    type: "Image",
    attrs: { name, src, compressMethod: "RLEReversed", format: "RGBA32", recolorEnable: "false" },
    children: [],
  };
}

function pointerResource(extra: Record<string, string> = {}): WatchfaceResource {
  return {
    id: "pointer-1",
    type: "DataItemPointer",
    attrs: {
      name: "Pointer1",
      source: "timeSecond",
      ref: "@pointer",
      parameter: "1000",
      supportRecolor: "false",
      pivotX: "6",
      pivotY: "140",
      angleStart: "0",
      angleRange: "360",
      valueStart: "0",
      valueRange: "60",
      ...extra,
    },
    children: [],
  };
}

function projectWithPointer(extra: Record<string, string> = {}): WatchfaceProject {
  const project = createBlankProject("O62");
  project.resources = [imageResource("pointer", "art/pointer.png"), pointerResource(extra)];
  project.assets = { "art/pointer.png": asset("art/pointer.png", 12, 140) };
  return project;
}

describe("导出前自动修复", () => {
  it("默认值一样的 supportRecolor 不再算「设备不支持」，并会被清掉", async () => {
    const project = projectWithPointer();
    expect(errorCodes(project)).not.toContain("unsupported-device-attribute");

    const repaired = await repairProject(project);
    expect(repaired.fixes.join("\n")).toContain("多余属性");
    const pointer = repaired.project.resources.find((entry) => entry.type === "DataItemPointer");
    expect(pointer?.attrs.supportRecolor).toBeUndefined();
    // 不改入参（界面还在用原来的 project 对象）
    expect(project.resources[1]?.attrs.supportRecolor).toBe("false");
    expect(errorCodes(repaired.project)).toEqual([]);
  });

  it("真的打开 supportRecolor 时不静默改写，仍然报错", async () => {
    const project = projectWithPointer({ supportRecolor: "true" });
    expect(errorCodes(project)).toContain("unsupported-device-attribute");

    const repaired = await repairProject(project);
    const pointer = repaired.project.resources.find((entry) => entry.type === "DataItemPointer");
    expect(pointer?.attrs.supportRecolor).toBe("true");
    expect(errorCodes(repaired.project)).toContain("unsupported-device-attribute");
  });

  it("删掉指向 Translation 的 Layout，并给 Translation 补默认条目", async () => {
    const project = createBlankProject("O62");
    project.resources = [{ id: "translation-1", type: "Translation", attrs: { name: "Translation1" }, children: [] }];
    project.themes[0].layouts = [{ id: "layout-1", attrs: { ref: "@Translation1", x: "0", y: "0" } }];
    expect(errorCodes(project)).toEqual(expect.arrayContaining(["wrong-reference-type", "empty-translation"]));

    const repaired = await repairProject(project);
    expect(repaired.project.themes[0].layouts).toHaveLength(0);
    const translation = repaired.project.resources[0];
    expect(translation.children).toHaveLength(1);
    expect(translation.children[0].attrs).toMatchObject({ language: "zh_CN", str: "表盘名称" });
    expect(errorCodes(repaired.project)).toEqual([]);
  });

  it("给空槽位自动建一个微件并引用它", async () => {
    const project = createBlankProject("O62");
    project.resources = [{ id: "slot-1", type: "Slot", attrs: { name: "Slot1", type: "widget" }, children: [] }];
    expect(errorCodes(project)).toContain("empty-widget-slot");

    const repaired = await repairProject(project);
    const widget = repaired.project.resources.find((entry) => entry.type === "Widget");
    const slot = repaired.project.resources.find((entry) => entry.type === "Slot");
    expect(widget).toBeTruthy();
    expect(slot?.children).toHaveLength(1);
    expect(slot?.children[0].attrs.ref).toBe(`@${widget?.attrs.name}`);
    expect(errorCodes(repaired.project)).toEqual([]);

    // 再修一次不应该有改动
    const again = await repairProject(repaired.project);
    expect(again.fixes).toEqual([]);
  });

  it("Layout 允许的类型与格式规范一致（不含 Translation）", () => {
    expect(LAYOUT_REFERENCE_TYPES).toContain("DataItemPointer");
    expect(LAYOUT_REFERENCE_TYPES).toContain("Widget");
    expect(LAYOUT_REFERENCE_TYPES).not.toContain("Translation");
  });

  it("图集统一尺寸取各项最大值", () => {
    expect(uniformCellSize([{ width: 10, height: 20 }, { width: 12, height: 20 }])).toEqual({ width: 12, height: 20 });
    expect(uniformCellSize([{ width: 10, height: 20 }, { width: 10, height: 20 }])).toBeNull();
    expect(uniformCellSize([{ width: 10, height: 20 }])).toBeNull();
  });

  it("图集尺寸不一致时在无 canvas 环境也能安全跳过", async () => {
    const project = createBlankProject("O62");
    project.resources = [
      {
        id: "digits",
        type: "ImageArray",
        attrs: { name: "数字图集", compressMethod: "RLEReversed", format: "RGBA32", recolorEnable: "false" },
        children: [
          { id: "c1", attrs: { src: "generated/digits/0.png" } },
          { id: "c2", attrs: { src: "generated/digits/1.png" } },
        ],
      },
    ];
    project.assets = {
      "generated/digits/0.png": asset("generated/digits/0.png", 40, 84),
      "generated/digits/1.png": asset("generated/digits/1.png", 24, 84),
    };
    expect(errorCodes(project)).toContain("image-array-size-mismatch");

    const repaired = await repairProject(project);
    // jsdom 没有 createImageBitmap：不报错、不改数据、保留原错误
    expect(errorCodes(repaired.project)).toContain("image-array-size-mismatch");
    expect(repaired.fixes.join("\n")).not.toContain("补透明边");
  });
});

describe("导出前自动修复（dev.9：必填素材属性）", () => {
  function fileResource(name: string): WatchfaceResource {
    return { id: `file-${name}`, type: "File", attrs: { name }, children: [] };
  }

  it("Image 缺少 src：用工程里已有的图片补上，不再报 missing-attribute", async () => {
    const project = createBlankProject("O62");
    project.resources = [
      imageResource("bg", "art/bg.png"),
      { id: "image-1", type: "Image", attrs: { name: "Image1" }, children: [] },
    ];
    project.assets = { "art/bg.png": asset("art/bg.png", 464, 464) };
    expect(errorCodes(project)).toContain("missing-attribute");

    const repaired = await repairProject(project);
    const image = repaired.project.resources.find((entry) => entry.attrs.name === "Image1");
    expect(image?.attrs.src).toBe("art/bg.png");
    expect(errorCodes(repaired.project)).toEqual([]);
    expect(repaired.fixes.join("\n")).toContain("缺少图片");
  });

  it("工程里一张图都没有时生成内置占位图，导出依然能过校验", async () => {
    const project = createBlankProject("O62");
    project.resources = [{ id: "image-1", type: "Image", attrs: { name: "Image1" }, children: [] }];

    const repaired = await repairProject(project);
    const image = repaired.project.resources[0];
    expect(image.attrs.src).toBe(PLACEHOLDER_IMAGE_PATH);
    expect(repaired.project.assets[PLACEHOLDER_IMAGE_PATH]).toBeTruthy();
    expect(repaired.project.assetFolders).toContain("_generated");
    expect(errorCodes(repaired.project)).toEqual([]);
  });

  it("空 ImageArray 补一张图；引用不存在文件的子项被移除", async () => {
    const project = createBlankProject("O62");
    project.resources = [
      imageResource("bg", "art/bg.png"),
      { id: "array-1", type: "ImageArray", attrs: { name: "ImageArray1" }, children: [] },
      {
        id: "array-2",
        type: "ImageArray",
        attrs: { name: "ImageArray2" },
        children: [
          { id: "c1", attrs: { src: "art/bg.png" } },
          { id: "c2", attrs: { src: "art/missing.png" } },
        ],
      },
    ];
    project.assets = { "art/bg.png": asset("art/bg.png", 64, 64) };
    expect(errorCodes(project)).toContain("empty-image-array");

    const repaired = await repairProject(project);
    const empty = repaired.project.resources.find((entry) => entry.attrs.name === "ImageArray1");
    const partial = repaired.project.resources.find((entry) => entry.attrs.name === "ImageArray2");
    expect(empty?.children).toHaveLength(1);
    expect(empty?.children[0].attrs.src).toBe("art/bg.png");
    expect(partial?.children.map((child) => child.attrs.src)).toEqual(["art/bg.png"]);
    expect(errorCodes(repaired.project)).toEqual([]);
  });

  it("File 没有 filename：工程里有文件素材就补上", async () => {
    const project = createBlankProject("O62");
    project.resources = [fileResource("File1")];
    project.assets = { "scripts/init.lua": { path: "scripts/init.lua", blob: new Blob(["print(1)"]), url: "blob:lua" } };
    project.themes[0].layouts = [{ id: "layout-file-1", attrs: { ref: "@File1", x: "0", y: "0" } }];
    expect(errorCodes(project)).toContain("missing-attribute");

    const repaired = await repairProject(project);
    const filled = repaired.project.resources.find((entry) => entry.attrs.name === "File1");
    expect(filled?.attrs.filename).toBe("scripts/init.lua");
    expect(repaired.project.themes[0].layouts.map((layout) => layout.attrs.ref)).toEqual(["@File1"]);
    expect(errorCodes(repaired.project)).toEqual([]);
  });

  it("File 没有 filename 且工程里没有文件素材：删掉空壳资源，连带清掉它的图层", async () => {
    const project = createBlankProject("O62");
    project.resources = [fileResource("File1")];
    project.themes[0].layouts = [{ id: "layout-file-1", attrs: { ref: "@File1", x: "0", y: "0" } }];

    const repaired = await repairProject(project);
    expect(repaired.project.resources).toHaveLength(0);
    expect(repaired.project.themes[0].layouts).toHaveLength(0);
    expect(repaired.fixes.join("\n")).toContain("附加文件");
    expect(errorCodes(repaired.project)).toEqual([]);
  });

  it("再修一次不会有新改动（幂等）", async () => {
    const project = createBlankProject("O62");
    project.resources = [{ id: "image-1", type: "Image", attrs: { name: "Image1" }, children: [] }];
    const repaired = await repairProject(project);
    const again = await repairProject(repaired.project);
    expect(again.fixes).toEqual([]);
  });

  it("用户现场复现：Image1 / ImageArray1 / File1 三个空壳修完就能导出", async () => {
    const project = createBlankProject("O62");
    project.resources = [
      { id: "image-1", type: "Image", attrs: { name: "Image1" }, children: [] },
      { id: "array-1", type: "ImageArray", attrs: { name: "ImageArray1" }, children: [] },
      { id: "file-1", type: "File", attrs: { name: "File1" }, children: [] },
    ];
    project.themes[0].layouts = [
      { id: "layout-1", attrs: { ref: "@Image1", x: "100", y: "100" } },
      { id: "layout-2", attrs: { ref: "@ImageArray1", x: "200", y: "200" } },
    ];
    const before = errorCodes(project);
    expect(before).toContain("missing-attribute");
    expect(before).toContain("empty-image-array");

    const repaired = await repairProject(project);
    expect(errorCodes(repaired.project)).toEqual([]);
    expect(repaired.project.themes[0].layouts.map((layout) => layout.attrs.ref)).toEqual(["@Image1", "@ImageArray1"]);
    expect(repaired.fixes.join("\n")).toContain("Image1");
    // 标题里那句「修复后才能导出」对应的就是这一步：修复后校验必须干净。
    expect(validateProject(repaired.project).some((entry) => entry.severity === "error")).toBe(false);
  });
});

describe("导出前自动修复（dev.14：数据源写法）", () => {
  function numberProject(source: string): WatchfaceProject {
    const project = createBlankProject("O62");
    project.resources = [
      {
        id: "digits",
        type: "ImageArray",
        attrs: { name: "数字图集", compressMethod: "RLEReversed", format: "RGBA32", recolorEnable: "false" },
        children: [
          { id: "c1", attrs: { src: "generated/digits/0.png" } },
          { id: "c2", attrs: { src: "generated/digits/1.png" } },
        ],
      },
      {
        id: "number-1",
        type: "DataItemImageNumber",
        attrs: {
          name: "ImageNumber1",
          source,
          ref: "@数字图集",
          parameter: "1000",
          supportRecolor: "false",
          totalDigits: "2",
          decimalDigits: "0",
          leadingZero: "false",
          trailingZero: "false",
          decimalOffsetX: "0",
          space: "0",
        },
        children: [],
      },
    ];
    project.assets = {
      "generated/digits/0.png": asset("generated/digits/0.png", 24, 84),
      "generated/digits/1.png": asset("generated/digits/1.png", 24, 84),
    };
    return project;
  }

  it("新增（2.1.1 修订）：图片格式归一化成 indexed8，并说明原因", async () => {
    const project = createBlankProject("O62");
    project.resources = [imageResource("big", "art/big.png")];
    project.assets = { "art/big.png": asset("art/big.png", 464, 464) };
    project.themes[0]!.layouts = [{ id: "l1", attrs: { ref: "@big", x: "0", y: "0" } }];
    const repaired = await repairProject(project);
    expect(repaired.project.resources[0]!.attrs.format).toBe("indexed8");
    expect(repaired.fixes.join("\n")).toContain("indexed8");
  });

  it("新增（2.1.1 修订）：样式预览引用了背景大图会被清掉（避免 807 KB 的预览块）", async () => {
    const project = createBlankProject("O62");
    project.resources = [imageResource("bg", "art/bg.png")];
    project.assets = { "art/bg.png": asset("art/bg.png", 1536, 1152) };
    project.themes[0]!.attrs.preview = "@bg";
    const repaired = await repairProject(project);
    expect(repaired.project.themes[0]!.attrs.preview).toBeUndefined();
    expect(repaired.fixes.join("\n")).toContain("预览图引用");
  });

  it("新增（2.1.1 修订）：合格的 326×326 预览图引用不会被清", async () => {
    const project = createBlankProject("O62");
    project.resources = [{
      id: "preview-res",
      type: "Image",
      attrs: { name: "_preview_样式1_normal", src: "_preview/样式1_normal.png", compressMethod: "RLEReversed", format: "indexed8" },
      children: [],
    }];
    project.assets = { "_preview/样式1_normal.png": asset("_preview/样式1_normal.png", 326, 326) };
    project.themes[0]!.attrs.preview = "@_preview_样式1_normal";
    const repaired = await repairProject(project);
    expect(repaired.project.themes[0]!.attrs.preview).toBe("@_preview_样式1_normal");
  });

  it("0x 前缀的十六进制改成指标名称后导出不再被拦", async () => {
    // 真机报错：Resources/DataItemImageNumber[@name='ImageNumber1'] source 必须为指标名称或不带 0x 的十六进制代码
    const project = numberProject("0x0811");
    expect(errorCodes(project)).toContain("invalid-data-source");

    const repaired = await repairProject(project);
    const number = repaired.project.resources.find((entry) => entry.attrs.name === "ImageNumber1");
    expect(number?.attrs.source).toBe("timeHour");
    expect(repaired.fixes.join("\n")).toContain("数据源");
    expect(errorCodes(repaired.project)).toEqual([]);
  });

  it("中文指标名与大小写不同的写法同样被归一化", async () => {
    const minute = await repairProject(numberProject("分钟"));
    expect(minute.project.resources.find((entry) => entry.attrs.name === "ImageNumber1")?.attrs.source).toBe("timeMinute");
    expect(errorCodes(minute.project)).toEqual([]);

    const second = await repairProject(numberProject("TIMESECOND"));
    expect(second.project.resources.find((entry) => entry.attrs.name === "ImageNumber1")?.attrs.source).toBe("timeSecond");
    expect(errorCodes(second.project)).toEqual([]);
  });

  it("认不出来的写法原样保留并继续报错，不替用户猜一个指标", async () => {
    const project = numberProject("bad-name!");
    const repaired = await repairProject(project);
    expect(repaired.project.resources.find((entry) => entry.attrs.name === "ImageNumber1")?.attrs.source).toBe("bad-name!");
    expect(errorCodes(repaired.project)).toContain("invalid-data-source");
  });
});

/**
 * 新增测试（HoroSmith 2026-12-08，2.1.1 修复）：旧工程里的 JPG 素材在导出前转成 PNG。
 *
 * 真机现场：导入 JPG 后尺寸读不出来；就算补上尺寸，导出仍会被
 * 「图片资源必须使用 PNG」拦住，而旧逻辑会把它当成「缺少图片」换成占位图。
 */
describe("非 PNG 素材转码", () => {
  const PNG_BYTES = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01);
  const JPEG_BYTES = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46);

  function jpegAsset(path: string, width = 40, height = 30): ProjectAsset {
    return {
      path,
      blob: new Blob([JPEG_BYTES as unknown as BlobPart], { type: "image/jpeg" }),
      url: `blob:${path}`,
      width,
      height,
      imageMetadataLoaded: true,
    };
  }

  function projectWithJpeg(): WatchfaceProject {
    const project = createBlankProject("O62");
    const image = imageResource("Photo", "art/photo.jpg");
    project.resources = [image];
    project.assets = { "art/photo.jpg": jpegAsset("art/photo.jpg") };
    project.themes[0].layouts = [{ id: "layout-photo", attrs: { ref: "@Photo", x: "0", y: "0" } }];
    return project;
  }

  /** jsdom 没有 canvas：临时装上「能解码、能导出 PNG」的假实现。 */
  function stubRasterPipeline(width = 40, height = 30): () => void {
    const originalBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
    (globalThis as { createImageBitmap?: unknown }).createImageBitmap = async () => ({
      width,
      height,
      close: () => undefined,
    });
    const context = {
      clearRect: () => undefined,
      drawImage: () => undefined,
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
    } as unknown as CanvasRenderingContext2D;
    const getContext = HTMLCanvasElement.prototype.getContext;
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.getContext = (() => context) as unknown as typeof getContext;
    HTMLCanvasElement.prototype.toBlob = ((callback: (blob: Blob | null) => void) => {
      callback(new Blob([PNG_BYTES as unknown as BlobPart], { type: "image/png" }));
    }) as typeof toBlob;
    return () => {
      (globalThis as { createImageBitmap?: unknown }).createImageBitmap = originalBitmap;
      HTMLCanvasElement.prototype.getContext = getContext;
      HTMLCanvasElement.prototype.toBlob = toBlob;
    };
  }

  it("JPG 素材转成 PNG，并改写资源里的 src（旧路径交给调用方删除）", async () => {
    const restore = stubRasterPipeline();
    try {
      const project = projectWithJpeg();
      const repaired = await repairProject(project);
      expect(repaired.project.assets["art/photo.jpg"]).toBeUndefined();
      expect(repaired.project.assets["art/photo.png"]?.width).toBe(40);
      const image = repaired.project.resources.find((entry) => entry.type === "Image");
      expect(image?.attrs.src).toBe("art/photo.png");
      expect(repaired.removedAssetPaths).toEqual(["art/photo.jpg"]);
      expect(repaired.changedAssets?.map((entry) => entry.path)).toEqual(["art/photo.png"]);
      expect(repaired.fixes.join("\n")).toContain("不是 PNG");
      expect(errorCodes(repaired.project)).not.toContain("invalid-image-extension");
    } finally {
      restore();
    }
  });

  it("重名 PNG 已存在时避让成 _2，不覆盖工程里别的素材", async () => {
    const restore = stubRasterPipeline();
    try {
      const project = projectWithJpeg();
      project.assets["art/photo.png"] = asset("art/photo.png", 12, 12);
      const repaired = await repairProject(project);
      expect(repaired.project.assets["art/photo.png"]?.width).toBe(12);
      expect(repaired.project.assets["art/photo_2.png"]?.width).toBe(40);
      const image = repaired.project.resources.find((entry) => entry.type === "Image");
      expect(image?.attrs.src).toBe("art/photo_2.png");
    } finally {
      restore();
    }
  });

  it("转码不可用时保留原引用，不换成占位图（校验器会如实报「必须使用 PNG」）", async () => {
    // jsdom 没有 createImageBitmap：等同于环境不支持
    const project = projectWithJpeg();
    const repaired = await repairProject(project);
    const image = repaired.project.resources.find((entry) => entry.type === "Image");
    expect(image?.attrs.src).toBe("art/photo.jpg");
    expect(repaired.project.assets[PLACEHOLDER_IMAGE_PATH]).toBeUndefined();
    expect(errorCodes(repaired.project)).toContain("invalid-image-extension");
  });

  it("已经是 PNG 的工程不会被动（幂等）", async () => {
    const restore = stubRasterPipeline();
    try {
      const repaired = await repairProject(projectWithJpeg());
      const again = await repairProject(repaired.project);
      expect(again.fixes).toEqual([]);
      expect(again.removedAssetPaths).toEqual([]);
      expect(again.project.assets["art/photo.png"]?.width).toBe(40);
    } finally {
      restore();
    }
  });
});
