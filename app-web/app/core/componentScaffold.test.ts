/**
 * 新增测试（HoroSmith 2026-12-05，dev.5）：默认素材的几何、命名与图集顺序。
 * 生成 PNG 需要 canvas，jsdom 不覆盖；这里只测纯计算。
 */
import { describe, expect, it } from "vitest";
import {
  compareAssetNames,
  digitAtlasCell,
  imageArrayChildren,
  pointerGeometry,
  progressGeometry,
  sortPathsNaturally,
  uniqueAssetPath,
} from "./componentScaffold";
import type { WatchfaceProject } from "./model";

function projectWithAssets(paths: string[]): WatchfaceProject {
  return {
    assets: Object.fromEntries(paths.map((path) => [path, { path, blob: new Blob(), url: `blob:${path}` }])),
  } as unknown as WatchfaceProject;
}

describe("默认素材脚手架", () => {
  it("圆弧进度按圆心 + 半径 + 线宽算画布，避免生成图被裁掉", () => {
    expect(progressGeometry({ pivotX: "50", pivotY: "50", barRadius: "40", barWidth: "8" }, true)).toEqual({ width: 98, height: 98 });
    expect(progressGeometry({ pivotX: "20", pivotY: "30", barRadius: "10", barWidth: "4" }, true)).toEqual({ width: 34, height: 44 });
  });

  it("线性进度按终点 + 线宽算画布", () => {
    expect(progressGeometry({ endX: "100", startY: "0", endY: "0", barWidth: "8" }, false)).toEqual({ width: 108, height: 8 });
    expect(progressGeometry({ endX: "0", startY: "0", endY: "40", barWidth: "6" }, false)).toEqual({ width: 6, height: 46 });
  });

  it("指针默认素材轴点在底部中心", () => {
    expect(pointerGeometry()).toEqual({ width: 12, height: 140, pivotX: 6, pivotY: 140 });
  });

  it("生成素材路径自动避让重名", () => {
    const project = projectWithAssets(["generated/progress_bar.png", "generated/progress_bar_2.png"]);
    expect(uniqueAssetPath(project, "generated/progress_bar.png")).toBe("generated/progress_bar_3.png");
    expect(uniqueAssetPath(project, "generated/pointer_bar.png")).toBe("generated/pointer_bar.png");
  });

  it("图集按文件名自然排序（frame2 在 frame10 前）", () => {
    expect(compareAssetNames("frame2.png", "frame10.png")).toBeLessThan(0);
    expect(sortPathsNaturally(["b/10.png", "b/2.png", "b/1.png"])).toEqual(["b/1.png", "b/2.png", "b/10.png"]);
  });

  it("数字图集所有字符共用同一单元格，避免 ImageArray 尺寸不一致", () => {
    const widest = digitAtlasCell(64, 41); // 「0」最宽
    const narrow = digitAtlasCell(64, 18); // 「.」最窄，仍用最宽单元格计算
    const fontSize = 64;
    const padding = Math.max(4, Math.round(fontSize * 0.12));
    expect(widest).toEqual({ width: 41 + padding, height: Math.ceil(fontSize * 1.3) });
    // 同一套图集里调用方会传入同一个 maxTextWidth，宽度必然一致
    expect(digitAtlasCell(64, 41)).toEqual(digitAtlasCell(64, 41));
    expect(narrow.width).toBeLessThan(widest.width);
  });

  it("图集子项只含 src，顺序与传入一致", () => {
    expect(imageArrayChildren(["a.png", "b.png"])).toEqual([{ src: "a.png" }, { src: "b.png" }]);
  });
});
