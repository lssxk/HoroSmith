/**
 * 重写测试（HoroSmith 2026-12-05，dev.6）：编译面板分步进度。
 * dev.5 的「点了没反应」回归点在这里锁死：
 *   - 面板一打开就有可见的分步进度；
 *   - 未保存的工程也能直接编译（不再依赖保存链路）；
 *   - Worker 不可用会退回主线程并提示；
 *   - 失败时把错误原文摆出来。
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildBinDialog } from "./BuildBinDialog";
import { useEditorStore } from "../../store/editorStore";
import { compileWatchface, createCompileInput, WatchfaceCompileError } from "../../core/compiler";
import { createBlankProject, getDeviceDefinition } from "../../core/model";
import { solidColorPng } from "../../core/previewFallback";

const mocks = vi.hoisted(() => ({
  compile: vi.fn(),
  write: vi.fn(),
  previews: vi.fn(),
  exportDownloads: vi.fn(),
  saveDocument: vi.fn(),
}));

vi.mock("../../core/compiler/workerClient", () => ({
  compileWatchfaceSmart: mocks.compile,
}));

vi.mock("../../core/compiler/storage", () => ({
  writeResourceBin: mocks.write,
}));

const hostBridgeMock = vi.hoisted(() => ({ ready: { value: false } }));

vi.mock("../../core/fs/hostBridge", () => ({
  toast: vi.fn(),
  isHostBridgeReady: () => hostBridgeMock.ready.value,
  // dev.11：面板会显示当前走的宿主通道（port / native / none）
  hostBridgeChannel: () => (hostBridgeMock.ready.value ? "port" : "none"),
  isAndroidWebView: () => false,
  initHostBridge: async () => hostBridgeMock.ready.value,
  // dev.9：导出现在返回 { path, kind, note }（kind = downloads | app），不再是裸字符串
  exportBytesToDownloads: mocks.exportDownloads,
  saveFileToDevice: mocks.saveDocument,
  getStorageState: vi.fn(async () => ({ api: 34, granted: true, folder: "制作表盘导出", appDir: "/data/app" })),
  requestStorageAccess: vi.fn(async () => ({ started: true, granted: true })),
}));

vi.mock("../previewImages", () => ({
  // dev.12：面板要先按样本口径（326）算兜底预览尺寸
  PREVIEW_MAX_SIDE: 326,
  generateThemePreviews: mocks.previews,
  applyThemePreviews: (project: { themes: Array<{ attrs: Record<string, string> }> }) => ({
    ...project,
    themes: project.themes.map((theme) => ({
      ...theme,
      attrs: { ...theme.attrs, preview: theme.attrs.preview || "@_preview_0" },
    })),
  }),
}));

// dev.12：面板会跑「产物自检」，假字节过不了 —— 这里用一份真实编译出来的合法 bin。
let COMPILE_RESULT: {
  bytes: Uint8Array;
  size: number;
  faceCount: number;
  resourceCount: number;
  sha256: string;
};

beforeAll(async () => {
  const project = createBlankProject("O62");
  const blob = await solidColorPng(326, 326, "#101010");
  project.assets["preview.png"] = {
    path: "preview.png",
    blob,
    url: "",
    width: 326,
    height: 326,
    imageMetadataLoaded: true,
    lastModified: 1,
  };
  project.resources.push({
    id: "preview-image",
    type: "Image",
    attrs: { name: "preview", src: "preview.png", format: "indexed8", compressMethod: "RLEReversed" },
    children: [],
  });
  project.themes[0].attrs.preview = "@preview";
  const compiled = await compileWatchface(createCompileInput(project), { device: getDeviceDefinition("O62") });
  COMPILE_RESULT = {
    bytes: compiled.bytes,
    size: compiled.size,
    faceCount: compiled.faceCount,
    resourceCount: compiled.resourceCount,
    sha256: compiled.sha256,
  };
});

async function waitFor(predicate: () => boolean, timeout = 6000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("等待界面状态超时");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function renderDialog(): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(createElement(BuildBinDialog, {
    open: true,
    directory: {} as FileSystemDirectoryHandle,
    diagnostics: [],
    onClose: () => undefined,
  }));
  await new Promise((resolve) => setTimeout(resolve, 60));
  return { container, root };
}

describe("编译面板", () => {
  beforeEach(() => {
    mocks.compile.mockReset();
    mocks.write.mockReset();
    mocks.previews.mockReset();
    mocks.exportDownloads.mockReset();
    mocks.saveDocument.mockReset();
    mocks.exportDownloads.mockResolvedValue({ path: "下载/制作表盘导出/resource.bin", kind: "downloads" });
    mocks.saveDocument.mockResolvedValue("resource.bin");
    mocks.write.mockResolvedValue(undefined);
    mocks.compile.mockResolvedValue(COMPILE_RESULT);
    mocks.previews.mockResolvedValue([
      { themeId: "theme", resourceName: "_preview_0", fileName: "preview.png", blob: new Blob([]) },
    ]);
    hostBridgeMock.ready.value = false;
    useEditorStore.getState().resetProject("O62");
  });

  it("一打开就有分步进度，未保存的工程也能编译成功", async () => {
    const { container, root } = await renderDialog();
    // 关键回归：没有任何保存动作，也要编译
    await waitFor(() => mocks.compile.mock.calls.length === 1);
    await waitFor(() => container.textContent!.includes("编译成功"));
    expect(container.textContent).toContain("校验项目");
    expect(container.textContent).toContain("编译 resource.bin");
    expect(container.textContent).toContain("编译成功");
    expect(container.textContent).toContain("导出到下载目录");
    expect(mocks.write).toHaveBeenCalledTimes(1);
    root.unmount();
    container.remove();
  });

  it("编译成功且原生桥可用时，自动写进下载目录并把路径显示出来", async () => {
    hostBridgeMock.ready.value = true;
    const { container, root } = await renderDialog();
    await waitFor(() => container.textContent!.includes("下载/制作表盘导出/resource.bin"));
    expect(mocks.exportDownloads).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("已保存到");
    root.unmount();
    container.remove();
    hostBridgeMock.ready.value = false;
  });

  it("只能落到应用专属目录时自动改走系统保存对话框（不再留下找不到的文件）", async () => {
    hostBridgeMock.ready.value = true;
    mocks.exportDownloads.mockResolvedValue({
      path: "/storage/emulated/0/Android/data/com.horosmith.app/files/制作表盘导出/resource.bin",
      kind: "app",
      note: "系统不允许直接写公共下载目录",
    });
    const { container, root } = await renderDialog();
    await waitFor(() => mocks.saveDocument.mock.calls.length === 1);
    await waitFor(() => container.textContent!.includes("你刚才在系统对话框里选择的位置"));
    expect(container.textContent).toContain("已保存到");
    root.unmount();
    container.remove();
    hostBridgeMock.ready.value = false;
  });

  it("点「导出到下载目录」直接写 Download，不再走系统保存框", async () => {
    const { container, root } = await renderDialog();
    await waitFor(() => container.textContent!.includes("编译成功"));
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((entry) => entry.textContent?.includes("导出到下载目录"));
    expect(button).toBeTruthy();
    button!.click();
    await waitFor(() => container.textContent!.includes("下载/制作表盘导出/resource.bin"));
    expect(mocks.exportDownloads).toHaveBeenCalled();
    expect(mocks.exportDownloads.mock.calls[0][1]).toBe("resource.bin");
    expect(container.textContent).toContain("制作表盘导出");
    root.unmount();
    container.remove();
  });

  it("校验错误会逐条列出且不进入编译", async () => {
    useEditorStore.setState((current) => ({
      project: {
        ...current.project,
        resources: [
          ...current.project.resources,
          {
            id: "broken-progress",
            type: "DataItemArcProgressBar" as const,
            attrs: { name: "坏进度", source: "systemStatusBattery", ref: "" },
            children: [],
          },
        ],
      },
    }));
    const { container, root } = await renderDialog();
    await waitFor(() => container.textContent!.includes("缺少必填属性 ref"));
    expect(mocks.compile).not.toHaveBeenCalled();
    expect(container.textContent).toContain("复制错误信息");
    root.unmount();
    container.remove();
  });

  it("Worker 不可用时会提示已切换到兼容模式", async () => {
    mocks.compile.mockImplementation(async (
      _input: unknown,
      _options: unknown,
      _progress: unknown,
      _signal: unknown,
      smart: { onFallback?: (reason: string) => void },
    ) => {
      smart.onFallback?.("模块 Worker 不可用");
      return COMPILE_RESULT;
    });
    const { container, root } = await renderDialog();
    await waitFor(() => container.textContent!.includes("编译成功"));
    expect(container.textContent).toContain("兼容模式");
    root.unmount();
    container.remove();
  });

  it("编译失败时会展示错误原文并允许重试", async () => {
    mocks.compile.mockRejectedValue(new WatchfaceCompileError("引用了不存在的资源 _missing", [
      {
        id: "d1",
        severity: "error" as const,
        code: "missing-resource",
        message: "引用了不存在的资源 _missing",
        location: "resources/progress.xml",
      },
    ]));
    const { container, root } = await renderDialog();
    await waitFor(() => container.textContent!.includes("编译失败"));
    expect(container.textContent).toContain("引用了不存在的资源 _missing");
    expect(container.textContent).toContain("重新编译");
    root.unmount();
    container.remove();
  });
});
