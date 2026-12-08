/**
 * 新增测试（HoroSmith 2026-12-07，dev.9）：缩放后的素材必须真正写回工程目录。
 *
 * 用户反馈「改完图片缩放，导出完成或切后台再切回来就变回原比例」：
 * 根因是缩放只改了内存里的 Blob，素材页回到前台扫描 resources/ 时又用磁盘旧图覆盖。
 * 这里锁住两件事：① 写入期间被标记为 pending；② 扫描合并时 pending 路径以内存为准。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectAsset } from "../model";

const mocks = vi.hoisted(() => ({
  write: vi.fn(),
  flush: vi.fn(),
  insideWrite: [] as boolean[],
}));

vi.mock("../projectIO", () => ({ writeResourceAssets: mocks.write }));
vi.mock("./virtualFs", () => ({ flushVirtualFs: mocks.flush }));

import {
  clearAssetWritePending,
  isAssetWritePending,
  mergePendingAssets,
  persistProjectAssets,
  setActiveProjectDirectory,
} from "./assetSync";

function asset(path: string, width: number): ProjectAsset {
  return { path, blob: new Blob([new Uint8Array([width])]), url: `blob:${path}`, width, height: width };
}

describe("素材写回与扫描合并", () => {
  beforeEach(() => {
    mocks.write.mockReset();
    mocks.flush.mockReset();
    mocks.insideWrite.length = 0;
    setActiveProjectDirectory(null);
  });

  it("没有工程目录时安全跳过，不报错", async () => {
    await expect(persistProjectAssets([asset("art/a.png", 10)])).resolves.toBe(false);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("写入期间标记 pending，写完解除并提交虚拟文件系统", async () => {
    setActiveProjectDirectory({} as FileSystemDirectoryHandle);
    mocks.write.mockImplementation(async () => {
      mocks.insideWrite.push(isAssetWritePending("art/a.png"));
    });
    mocks.flush.mockResolvedValue(undefined);

    const written = await persistProjectAssets([asset("art/a.png", 10)]);
    expect(written).toBe(true);
    expect(mocks.insideWrite).toEqual([true]);
    expect(isAssetWritePending("art/a.png")).toBe(false);
    expect(mocks.flush).toHaveBeenCalledTimes(1);
  });

  it("写入失败也要解除 pending", async () => {
    setActiveProjectDirectory({} as FileSystemDirectoryHandle);
    mocks.write.mockRejectedValue(new Error("磁盘写入失败"));
    await expect(persistProjectAssets([asset("art/a.png", 10)])).rejects.toThrow("磁盘写入失败");
    expect(isAssetWritePending("art/a.png")).toBe(false);
  });

  it("扫描合并：pending 路径用内存版本，其余用磁盘版本，并释放被替换的 URL", async () => {
    setActiveProjectDirectory({} as FileSystemDirectoryHandle);
    const memory = asset("art/a.png", 40);
    const disk = asset("art/a.png", 400);
    const other = asset("art/b.png", 20);
    const released: ProjectAsset[] = [];
    mocks.write.mockImplementation(async () => {
      // 写入进行中，此时素材页扫描到旧图
      const merged = mergePendingAssets({ "art/a.png": disk, "art/b.png": other }, { "art/a.png": memory }, (item) => released.push(item));
      expect(merged["art/a.png"]).toBe(memory);
      expect(merged["art/b.png"]).toBe(other);
      expect(released).toEqual([disk]);
    });
    await persistProjectAssets([asset("art/a.png", 40)]);
    expect(mocks.write).toHaveBeenCalledTimes(1);
  });

  it("扫描合并：把缩放前的原始素材带到磁盘版本上（否则「还原原始尺寸」会消失）", () => {
    clearAssetWritePending(["art/a.png"]);
    const memory: ProjectAsset = {
      ...asset("art/a.png", 100),
      originalBlob: new Blob(["original"]),
      originalWidth: 200,
      originalHeight: 200,
    };
    const disk = asset("art/a.png", 100);
    const merged = mergePendingAssets({ "art/a.png": disk }, { "art/a.png": memory });
    expect(merged["art/a.png"]?.originalBlob).toBe(memory.originalBlob);
    expect(merged["art/a.png"]?.originalWidth).toBe(200);
    expect(merged["art/a.png"]?.width).toBe(100);
    // 已经带上原始素材的磁盘对象不再被反复替换（避免每次扫描都产生新对象）
    expect(mergePendingAssets(merged, { "art/a.png": memory })).toBe(merged);
  });

  it("没有 pending 时直接复用磁盘快照（不产生多余对象）", () => {
    const disk = { "art/a.png": asset("art/a.png", 10) };
    clearAssetWritePending(["art/a.png"]);
    expect(mergePendingAssets(disk, { "art/a.png": asset("art/a.png", 999) })).toBe(disk);
  });
});
