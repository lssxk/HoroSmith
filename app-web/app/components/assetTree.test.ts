/**
 * 新增测试（HoroSmith 2026-12-06，dev.8）：同一个图集的素材折叠成一个可展开节点。
 * 用户反馈：数字图集一次就 12 张 PNG，素材页平铺太长，希望「同图集折叠，点击展开」。
 */
import { describe, expect, it } from "vitest";
import { createAssetTree, groupAtlasFiles, type AssetAtlasGroup } from "./Sidebar";
import type { ProjectAsset } from "../core/model";

function asset(path: string): ProjectAsset {
  return { path, blob: new Blob(["x"]), url: `blob:${path}` };
}

function tree(assets: ProjectAsset[]) {
  return createAssetTree(
    Object.fromEntries(assets.map((entry) => [entry.path, entry])),
    ["generated", "generated/digits", "art"],
  );
}

describe("素材树里的图集折叠", () => {
  it("同一图集的多张素材收进一个虚拟节点", () => {
    const root = tree([
      asset("generated/digits/0.png"),
      asset("generated/digits/1.png"),
      asset("art/logo.png"),
    ]);
    const atlas: AssetAtlasGroup = {
      id: "atlas-1",
      name: "数字图集",
      members: new Set(["generated/digits/0.png", "generated/digits/1.png"]),
    };
    groupAtlasFiles(root, [atlas]);

    const digits = root.folders.get("generated")!.folders.get("digits")!;
    expect(digits.files).toHaveLength(0);
    const groups = [...digits.folders.values()];
    expect(groups).toHaveLength(1);
    expect(groups[0].synthetic).toBe(true);
    expect(groups[0].name).toBe("图集 · 数字图集");
    expect(groups[0].files.map((entry) => entry.path)).toEqual([
      "generated/digits/0.png",
      "generated/digits/1.png",
    ]);
    // 其他素材保持原位
    expect(root.folders.get("art")!.files.map((entry) => entry.path)).toEqual(["art/logo.png"]);
  });

  it("只有一个成员时不折叠（折起来反而更难找）", () => {
    const root = tree([asset("generated/digits/0.png")]);
    groupAtlasFiles(root, [{ id: "atlas-1", name: "数字图集", members: new Set(["generated/digits/0.png"]) }]);
    const digits = root.folders.get("generated")!.folders.get("digits")!;
    expect(digits.folders.size).toBe(0);
    expect(digits.files.map((entry) => entry.path)).toEqual(["generated/digits/0.png"]);
  });

  it("虚拟节点不会再被递归分组（避免自己套自己）", () => {
    const root = tree([asset("generated/digits/0.png"), asset("generated/digits/1.png")]);
    const atlas: AssetAtlasGroup = { id: "atlas-1", name: "数字图集", members: new Set(["generated/digits/0.png", "generated/digits/1.png"]) };
    groupAtlasFiles(root, [atlas]);
    groupAtlasFiles(root, [atlas]);
    const digits = root.folders.get("generated")!.folders.get("digits")!;
    expect([...digits.folders.values()]).toHaveLength(1);
  });
});
