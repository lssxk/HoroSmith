/**
 * 新增测试（HoroSmith 2026-12-04）：虚拟文件系统与工程往返。
 * 覆盖：目录/文件增删读写、整树导入导出、工程存盘（manifest.xml + description.xml）往返。
 */
import { describe, expect, it } from "vitest";
import {
  createVirtualRoot,
  importVirtualTree,
  readVirtualTree,
  type VirtualDirectoryHandle,
  type VirtualFileHandle,
} from "./virtualFs";
import { hasProjectFiles, importProjectFromEntries, saveProjectDirectory } from "../projectIO";
import { createBlankProject } from "../model";
import { parseManifest } from "../xml";

function root(): FileSystemDirectoryHandle {
  return createVirtualRoot("测试工程") as unknown as FileSystemDirectoryHandle;
}

describe("虚拟文件系统", () => {
  it("创建目录/文件并读写字节", async () => {
    const handle = root();
    const resources = await handle.getDirectoryHandle("resources", { create: true });
    const file = await resources.getFileHandle("a.txt", { create: true }) as unknown as VirtualFileHandle;
    const writable = await file.createWritable();
    await writable.write("hello");
    await writable.close();
    const read = await (await (await resources.getFileHandle("a.txt")).getFile()).text();
    expect(read).toBe("hello");
    expect((await file.getFile()).size).toBe(5);
  });

  it("读取不存在的文件抛 NotFoundError", async () => {
    const handle = root();
    await expect(handle.getFileHandle("missing.txt")).rejects.toThrow();
  });

  it("非空目录不带 recursive 删除会被拒绝", async () => {
    const handle = root();
    const dir = await handle.getDirectoryHandle("d", { create: true });
    await dir.getFileHandle("x.bin", { create: true });
    await expect(handle.removeEntry("d")).rejects.toThrow();
    await handle.removeEntry("d", { recursive: true });
    await expect(handle.getDirectoryHandle("d")).rejects.toThrow();
  });

  it("整树导入后能按相对路径读回", async () => {
    const handle = root();
    await importVirtualTree(handle, [
      { path: "resources/manifest.xml", bytes: new TextEncoder().encode("<Watchface/>") },
      { path: "resources/img/a.png", bytes: Uint8Array.of(1, 2, 3) },
    ], { clear: true });
    const tree = await readVirtualTree(handle);
    const paths = tree.map((entry) => entry.path).sort();
    expect(paths).toEqual(["resources/img/a.png", "resources/manifest.xml"]);
    expect(Array.from(tree.find((entry) => entry.path.endsWith("a.png"))!.data)).toEqual([1, 2, 3]);
  });

  it("保存空白工程后 hasProjectFiles 为 true，且读回工程一致", async () => {
    const handle = root() as unknown as VirtualDirectoryHandle;
    const project = createBlankProject("O62");
    project.watchface.name = "往返测试";
    await saveProjectDirectory(handle as unknown as FileSystemDirectoryHandle, project);
    expect(await hasProjectFiles(handle as unknown as FileSystemDirectoryHandle)).toBe(true);

    const tree = await readVirtualTree(handle as unknown as FileSystemDirectoryHandle);
    const entries = tree.map((entry) => ({ path: entry.path, file: new File([entry.data as unknown as BlobPart], entry.path.split("/").at(-1)!) }));
    const result = await importProjectFromEntries(entries, ["resources"], "O62", "测试工程");
    expect(result.blocked).toBe(false);
    expect(result.project?.watchface.name).toBe("往返测试");
    expect(result.project?.themes).toHaveLength(1);
    expect(result.project?.canvas.width).toBe(464);
  });

  it("空目录不是工程目录", async () => {
    const handle = root();
    expect(await hasProjectFiles(handle)).toBe(false);
  });

  it("同一份 manifest 从树里重新解析，主题与布局数一致", async () => {
    const handle = root();
    const project = createBlankProject("O62");
    project.themes[0].layouts.push({ id: "layout", attrs: { ref: "@missing", x: "10", y: "20" } });
    await saveProjectDirectory(handle, project);
    const manifest = await (await (await handle.getDirectoryHandle("resources")).getFileHandle("manifest.xml")).getFile();
    const parsed = parseManifest(await manifest.text(), "O62", {});
    expect(parsed.project?.themes[0].layouts).toHaveLength(1);
    expect(parsed.project?.themes[0].layouts[0].attrs.x).toBe("10");
  });
});
