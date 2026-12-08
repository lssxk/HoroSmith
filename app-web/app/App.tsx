/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-10：
 * 手机端 UI 重构（顶栏/底部导航/属性抽屉/悬浮添加）、虚拟 FS + IndexedDB、宿主桥双通道、自动保存与逐级返回、关于/捐赠/帮助入口、安装入口仅桌面保留
 * 上游：vendor/VelaWatchFaceEditor/src/App.tsx；改动明细见 app-web/MODIFICATIONS.md。
 */

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Code2,
  FileCode2,
  FolderOpen,
  FolderX,
  HelpCircle,
  Info,
  Loader2,
  Redo2,
  Palette,
  Save,
  ShieldCheck,
  Smartphone,
  Undo2,
} from "lucide-react";
import { CanvasStage } from "./components/CanvasStage";
import { Inspector } from "./components/Inspector";
import { Sidebar } from "./components/Sidebar";
import { PreviewBackgroundDropdown } from "./components/PreviewBackgroundDropdown";
import {
  createBlankProject,
  createId,
  DEVICE_PROFILES,
  findDeviceProfile,
  getDeviceProfile,
  getResourceName,
  getThemePreviewUrl,
  PROJECT_EDITOR_VERSION,
  refName,
  watchfaceDisplayName,
  type DeviceType,
  type Diagnostic,
  type ParseResult,
} from "./core/model";
import { applyThemePreviews, generateThemePreviews, type ThemePreviewImage } from "./components/previewImages";
import { AppIcon } from "./components/AppIcon";
import {
  disposeProjectAssets,
  hasProjectFiles,
  importProjectDirectory,
  saveProjectDirectory,
  saveProjectPreviewAssets,
  writeThemePreviewDirectory,
  type ProjectLoadProgress,
} from "./core/projectIO";
import { getWorkspaceValue, setWorkspaceValue } from "./core/recentProject";
import {
  clearVirtualWorkspace,
  createVirtualRoot,
  flushVirtualFs,
  importVirtualTree,
  readVirtualTree,
  restoreVirtualRoot,
} from "./core/fs/virtualFs";
import { callHost, initHostBridge, isHostBridgeReady, pickDirectoryFromDevice, saveTreeToDevice, toast } from "./core/fs/hostBridge";
import { DISCLAIMER_READ_SECONDS, DISCLAIMER_VERSION, DisclaimerGate, REPOSITORY_URL } from "./components/dialogs/DisclaimerGate";
import { setActiveProjectDirectory } from "./core/fs/assetSync";
import { StartScreen } from "./components/mobile/StartScreen";
import { DevicePickerSheet, rememberDevice } from "./components/mobile/DevicePickerSheet";
import { parseDescription } from "./core/description";
import { exportFileNameOf } from "./core/exportName";
import { isCustomFontAsset, preloadCustomFonts } from "./core/customFonts";
import { sortDiagnostics, validateProject } from "./core/validation";
import { parseManifest, serializeManifest } from "./core/xml";
import { useEditorStore } from "./store/editorStore";
import { dialogManager } from "./core/dialog";
import { ModalDialogHost } from "./components/ModalDialogHost";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useIsMobile } from "./hooks/useIsMobile";
import { MobileTopBar } from "./components/mobile/MobileTopBar";
import { MobileDock, type MobileTab } from "./components/mobile/MobileDock";
import { MobileMoreSheet, type MoreMenuItem } from "./components/mobile/MobileMoreSheet";
import { QuickAddSheet } from "./components/mobile/QuickAddSheet";
import { addComponentWithDefaults, addResourceWithAsset, componentNeedsDefaultAssets, resourceNeedsAsset } from "./core/componentSetup";
import { AddResourceDialog } from "./components/AddResourceDialog";
import { VideoAtlasDialog } from "./components/dialogs/VideoAtlasDialog";
import { BuildBinDialog } from "./components/dialogs/BuildBinDialog";
import { CodeEditorDialog } from "./components/dialogs/CodeEditorDialog";
import { AboutDialog } from "./components/dialogs/AboutDialog";
import { HelpDialog } from "./components/dialogs/HelpDialog";
import { DonationDialog } from "./components/dialogs/DonationDialog";

// 注意（dev.6）：编译面板不再走 lazy —— 曾经因为动态 chunk 加载失败 / 长时间挂起，
// Suspense fallback 是 null，用户点「编译」就是完全的静默无反应。
const MetricsDrawer = lazy(() =>
  import("./components/MetricsDrawer").then((module) => ({ default: module.MetricsDrawer }))
);
const DiagnosticsDrawer = lazy(() =>
  import("./components/drawers/DiagnosticsDrawer").then((module) => ({ default: module.DiagnosticsDrawer }))
);
const BoundaryDialog = lazy(() =>
  import("./components/dialogs/BoundaryDialog").then((module) => ({ default: module.BoundaryDialog }))
);
const DeviceDeployDialog = lazy(() =>
  import("./components/dialogs/DeviceDeployDialog").then((module) => ({ default: module.DeviceDeployDialog }))
);
export function App() {
  const project = useEditorStore((state) => state.project);
  const parseDiagnostics = useEditorStore((state) => state.parseDiagnostics);
  const loadProject = useEditorStore((state) => state.loadProject);
  const resetProject = useEditorStore((state) => state.resetProject);
  const setParseDiagnostics = useEditorStore((state) => state.setParseDiagnostics);
  const isProjectSelected = useEditorStore((state) => state.selection.kind === "project");
  const selection = useEditorStore((state) => state.selection);
  const setSelection = useEditorStore((state) => state.setSelection);
  const addResourceToCanvas = useEditorStore((state) => state.addResourceToCanvas);
  const updateLayout = useEditorStore((state) => state.updateLayout);
  const removeLayout = useEditorStore((state) => state.removeLayout);
  const duplicateLayout = useEditorStore((state) => state.duplicateLayout);
  const history = useEditorStore((state) => state.history);
  const future = useEditorStore((state) => state.future);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const contentRevision = useEditorStore((state) => state.contentRevision);
  const savedRevision = useEditorStore((state) => state.savedRevision);
  const markSaved = useEditorStore((state) => state.markSaved);
  const selectedThemeId = useEditorStore((state) => state.selectedThemeId);
  const previewMetrics = useEditorStore((state) => state.previewMetrics);
  const overrideCount = Object.keys(previewMetrics).length;
  const [projectDirectory, setProjectDirectory] = useState<FileSystemDirectoryHandle | null>(null);
  // 修复（dev.9）：登记当前工程目录，缩放后由 resourceScale 直接写回素材字节。
  useEffect(() => {
    setActiveProjectDirectory(projectDirectory);
  }, [projectDirectory]);
  const [isVirtualProject, setIsVirtualProject] = useState(false);
  const [virtualRoot, setVirtualRoot] = useState<FileSystemDirectoryHandle | null>(null);
  const [lastProjectName, setLastProjectName] = useState<string | null>(() => {
    try { return localStorage.getItem("horosmith:last-project"); } catch { return null; }
  });
  // 新增（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：首次打开强制阅读免责声明，倒计时结束才能确认。
  const [disclaimerAccepted, setDisclaimerAccepted] = useState<boolean>(() => {
    try { return localStorage.getItem("horosmith:disclaimer") === DISCLAIMER_VERSION; } catch { return false; }
  });
  const [disclaimerElapsed, setDisclaimerElapsed] = useState(0);

  const [restoringDirectory, setRestoringDirectory] = useState(true);
  const [bootBusy, setBootBusy] = useState<string | null>(null);
  const [loadProgress, setLoadProgress] = useState<ProjectLoadProgress | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>("canvas");
  const isMobile = useIsMobile();
  const [propsOpen, setPropsOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // 新增（dev.10）：右上角三点菜单 → 关于 → 捐赠。
  const [aboutOpen, setAboutOpen] = useState(false);
  // 新增（HoroSmith 2026-12-10）：新手帮助，以及「添加组件」打开时停在选图还是类型列表。
  const [helpOpen, setHelpOpen] = useState(false);
  const [quickAddInitial, setQuickAddInitial] = useState<"types" | "image">("types");
  // 新增（2.1.1 修订）：视频 → 帧动画（动态壁纸）对话框。
  const [videoAtlasOpen, setVideoAtlasOpen] = useState(false);
  const [donationOpen, setDonationOpen] = useState(false);
  const [addResourceOpen, setAddResourceOpen] = useState(false);
  const [devicePickerOpen, setDevicePickerOpen] = useState(false);
  const [sidebarTabRequest, setSidebarTabRequest] = useState<{ tab: "layouts" | "resources" | "files"; nonce: number } | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [directoryDiagnostics, setDirectoryDiagnostics] = useState<Diagnostic[]>([]);
  const [saving, setSaving] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const [boundaryResult, setBoundaryResult] = useState<ParseResult | null>(null);
  const [buildOpen, setBuildOpen] = useState(false);
  const [deployOpen, setDeployOpen] = useState(false);
  const [xmlEditorOpen, setXmlEditorOpen] = useState(false);
  const [xmlDraft, setXmlDraft] = useState("");
  const [xmlDiagnostics, setXmlDiagnostics] = useState<Diagnostic[]>([]);
  const diagnostics = useMemo(
    () => sortDiagnostics([...parseDiagnostics, ...validateProject(project)]),
    [parseDiagnostics, project],
  );
  const errorCount = diagnostics.filter((entry) => entry.severity === "error").length;
  const warningCount = diagnostics.filter((entry) => entry.severity === "warning").length;
  const clean = contentRevision === savedRevision;

  // 手机端：从列表里选中「资源/素材」时自动拉起属性抽屉；
  // 画布上点选元素只做选中，不再自动弹抽屉 —— 否则抽屉会盖住画布，拖不动元素。
  useEffect(() => {
    if (!isMobile) return;
    if (selection.kind === "resource" || selection.kind === "asset") {
      setPropsOpen(true);
    }
  }, [isMobile, selection]);

  const openSidebarTab = (tab: "layouts" | "resources" | "files") => {
    setSidebarTabRequest((current) => ({ tab, nonce: (current?.nonce ?? 0) + 1 }));
  };

  const handleMobileTab = (tab: MobileTab) => {
    setMobileTab(tab);
    setPropsOpen(false);
    if (tab === "assets") openSidebarTab("resources");
    if (tab === "layers") openSidebarTab("layouts");
  };

  const openQuickAdd = (mode: "types" | "image" = "types") => {
    setQuickAddInitial(mode);
    setQuickAddOpen(true);
  };

  /**
   * 修改（HoroSmith 2026-12-07，2.1.1）：手机素材页单击素材 = 打开它的属性页。
   *
   * 旧行为是单击直接 `addResourceToCanvas("Image")`，用户点一下就多出一份图、还得再删；
   * 放到画布改由素材属性页的「放到画布中心」按钮触发（见 AssetInspector）。
   */
  const openAssetInspector = (path: string) => {
    setSelection({ kind: "asset", path });
    setPropsOpen(true);
    if (isMobile) setMobileTab("assets");
  };

  // 手机「更多」菜单：桌面顶栏/工具栏的低频入口都在这里，功能不丢。
  // 新增（HoroSmith 2026-12-10）：按「常用 / 高级 / 危险」分组，新手默认只看第一段。
  const moreItems: MoreMenuItem[] = [
    {
      id: "theme-props",
      label: "表盘样式设置",
      description: "背景色、换色、预览图、删除样式",
      icon: <Palette size={18} />,
      group: "常用",
      onClick: () => { setSelection({ kind: "theme", themeId: selectedThemeId }); setPropsOpen(true); },
    },
    {
      id: "help",
      label: "使用帮助",
      description: "四步做好一个表盘；名词解释",
      icon: <HelpCircle size={18} />,
      group: "常用",
      onClick: () => setHelpOpen(true),
    },
    {
      id: "files",
      label: "表盘文件",
      description: "工程里的图片与文件，可删除",
      icon: <FolderOpen size={18} />,
      group: "高级",
      onClick: () => { setMobileTab("assets"); openSidebarTab("files"); },
    },
    {
      id: "xml",
      label: "编辑 XML 源码",
      description: "高级：直接改表盘结构（会校验后再载入）",
      icon: <FileCode2 size={18} />,
      group: "高级",
      onClick: () => openXmlEditor(),
    },
    {
      id: "save-device",
      label: "把工程文件存到手机",
      description: "导出 manifest.xml + 图片到手机文件夹",
      icon: <Save size={18} />,
      group: "高级",
      onClick: () => { void saveProjectToDevice(); },
    },
    {
      id: "build",
      label: "导出表盘文件",
      description: "生成 resource.bin 并保存到下载目录",
      icon: <Code2 size={18} />,
      group: "常用",
      onClick: () => handleBuild(),
    },
    // 移除（2.0.0-dev.25）：按用户要求删掉「更多」里的「推送到手表模拟器」入口。
    // 编译面板里的「推送到模拟器…」和桌面顶栏的「部署到模拟器」仍在，调试链路没断。
    {
      id: "metrics",
      label: "模拟数据",
      description: "统一改步数 / 心率等预览数据",
      icon: <Activity size={18} />,
      group: "高级",
      onClick: () => setMetricsOpen(true),
    },

    {
      id: "about",
      label: "关于",
      description: "开源协议、使用的开源仓库、开发者",
      icon: <Info size={18} />,
      group: "其他",
      onClick: () => setAboutOpen(true),
    },
    {
      id: "close",
      label: "关闭表盘，回到首页",
      description: "未保存会先确认；改动平时会自动保存",
      icon: <FolderX size={18} />,
      group: "其他",
      danger: true,
      onClick: () => { void closeProject(); },
    },
  ];

  const SIDEBAR_MIN_WIDTH = 260;
  const SIDEBAR_MAX_WIDTH = 560;
  const SIDEBAR_WIDTH_KEY = "sidebar-width";
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_MIN_WIDTH);
  const [sidebarResizing, setSidebarResizing] = useState(false);

  const INSPECTOR_MIN_WIDTH = 340;
  const INSPECTOR_MAX_WIDTH = 720;
  const INSPECTOR_DEFAULT_WIDTH = 380;
  const INSPECTOR_WIDTH_KEY = "inspector-width";
  const [inspectorWidth, setInspectorWidth] = useState(INSPECTOR_DEFAULT_WIDTH);
  const [inspectorResizing, setInspectorResizing] = useState(false);

  useEffect(() => {
    let active = true;
    void getWorkspaceValue<number>(SIDEBAR_WIDTH_KEY).then((width) => {
      if (active && typeof width === "number" && Number.isFinite(width)) {
        setSidebarWidth(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
      }
    });
    void getWorkspaceValue<number>(INSPECTOR_WIDTH_KEY).then((width) => {
      if (active && typeof width === "number" && Number.isFinite(width)) {
        setInspectorWidth(Math.min(INSPECTOR_MAX_WIDTH, Math.max(INSPECTOR_MIN_WIDTH, width)));
      }
    });
    return () => { active = false; };
  }, []);

  const startSidebarResize = (event: React.PointerEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    let width = startWidth;
    setSidebarResizing(true);
    const onMove = (moveEvent: PointerEvent) => {
      width = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, startWidth + (moveEvent.clientX - startX)));
      setSidebarWidth(width);
    };
    const onUp = () => {
      setSidebarResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      void setWorkspaceValue(SIDEBAR_WIDTH_KEY, width);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startInspectorResize = (event: React.PointerEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = inspectorWidth;
    let width = startWidth;
    setInspectorResizing(true);
    const onMove = (moveEvent: PointerEvent) => {
      width = Math.min(INSPECTOR_MAX_WIDTH, Math.max(INSPECTOR_MIN_WIDTH, startWidth - (moveEvent.clientX - startX)));
      setInspectorWidth(width);
    };
    const onUp = () => {
      setInspectorResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      void setWorkspaceValue(INSPECTOR_WIDTH_KEY, width);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const acceptImport = (result: ParseResult, directory: FileSystemDirectoryHandle | null): boolean => {
    if (result.blocked || !result.project) {
      if (result.project) disposeProjectAssets(result.project);
      if (projectDirectory || isVirtualProject) setBoundaryResult({ ...result, project: null });
      else setDirectoryDiagnostics(result.diagnostics);
      return false;
    }
    disposeProjectAssets(project);
    loadProject(result.project, result.diagnostics, !result.newProject);
    setProjectDirectory(directory);
    setIsVirtualProject(directory === null);
    setDirectoryDiagnostics([]);
    return true;
  };

  // ── 启动：初始化宿主桥 + 恢复虚拟工作区（IndexedDB）─────────────────────────
  useEffect(() => {
    let active = true;
    void (async () => {
      setBootBusy("正在准备离线工作区…");
      const bridged = await initHostBridge(1500);
      let root: unknown = null;
      try {
        root = await restoreVirtualRoot();
      } catch (error) {
        console.warn("恢复本机工作区失败：", error);
      }
      if (!active) return;
      if (root) {
        const directory = root as FileSystemDirectoryHandle;
        setVirtualRoot(directory);
        // 启动不再自动进入上次工程：只把「继续上次工程」的入口准备好。
        // 这样打开软件一定会停在首页，不会莫名进入一个半成品工程。
        if (await hasProjectFiles(directory)) {
          try {
            const handle = await directory.getFileHandle("description.xml");
            const attrs = parseDescription(await (await handle.getFile()).text());
            if (attrs.name) setLastProjectName(attrs.name);
          } catch {
            /* description.xml 缺失或损坏时保持 localStorage 里的名字 */
          }
        }
      }
      if (!bridged) toast("浏览器调试模式：导出走 Blob 下载，工程自动保存在本机 IndexedDB");
      if (!active) return;
      setBootBusy(null);
      setRestoringDirectory(false);
      setWorkspaceReady(true);
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rememberName = (name: string) => {
    setLastProjectName(name);
    try { localStorage.setItem("horosmith:last-project", name); } catch { /* 忽略 */ }
  };

  // ── 新建空白表盘（机型由用户选择，不再写死 O62）──────────────────────────
  const startNewBlankProject = async (device: DeviceType) => {
    if (lastProjectName) {
      const ok = await dialogManager.confirm({
        title: "新建表盘",
        message: `新建会覆盖本机自动保存的「${lastProjectName}」。已经导出到手机的文件不受影响。继续吗？`,
        confirmText: "新建并替换",
        cancelText: "取消",
        danger: true,
      });
      if (!ok) return;
    }
    setLoadProgress({ phase: "scanning", message: "正在建立空白工程…", percent: 20 });
    try {
      await clearVirtualWorkspace();
      const root = createVirtualRoot("我的表盘") as unknown as FileSystemDirectoryHandle;
      setVirtualRoot(root);
      const blank = createBlankProject(device);
      blank.device = device;
      blank.description.deviceType = device;
      blank.description.size = `${blank.canvas.width}x${blank.canvas.height}`;
      blank.description.shape = blank.canvas.width === blank.canvas.height ? "round" : "square";
      blank.watchface.name = "我的表盘";
      blank.description.name = "我的表盘";
      blank.description.version = PROJECT_EDITOR_VERSION;
      await saveProjectDirectory(root, blank);
      await flushVirtualFs();
      // 空白工程已经写过 manifest.xml + description.xml，直接标记为「已保存」。
      const result: ParseResult = { project: blank, diagnostics: [], blocked: false };
      if (acceptImport(result, root)) {
        rememberName("我的表盘");
        setMobileTab("canvas");
      }
    } catch (error) {
      setDirectoryDiagnostics([{
        id: createId("blank"),
        severity: "error",
        code: "blank-project-error",
        message: error instanceof Error ? error.message : "新建空白工程失败",
        location: "本地工作区",
      }]);
    } finally {
      setLoadProgress(null);
    }
  };

  // 打开工程时优先读 description.xml 的机型；没有就按画布尺寸匹配，最后才回退 O62。
  const detectProjectDevice = async (root: FileSystemDirectoryHandle): Promise<DeviceType> => {
    try {
      const handle = await root.getFileHandle("description.xml");
      const attrs = parseDescription(await (await handle.getFile()).text());
      const declared = attrs.deviceType;
      if (declared && findDeviceProfile(declared)) return declared as DeviceType;
      const size = /(\d+)\s*[xX×]\s*(\d+)/.exec(attrs.size ?? "");
      if (size) {
        const width = Number(size[1]);
        const height = Number(size[2]);
        const hit = DEVICE_PROFILES.find((profile) => profile.width === width && profile.height === height);
        if (hit) return hit.id as DeviceType;
      }
    } catch {
      /* 没有描述文件时走尺寸匹配失败 → 默认 */
    }
    return "O62";
  };

  // ── 从手机 SAF 目录导入工程（Android 宿主）／webkitdirectory 回退（浏览器）──
  const openProjectFromDevice = async () => {
    if (lastProjectName) {
      const ok = await dialogManager.confirm({
        title: "打开工程目录",
        message: `新建会覆盖本机自动保存的「${lastProjectName}」。已经导出到手机的文件不受影响。继续吗？`,
        confirmText: "继续打开",
        cancelText: "取消",
      });
      if (!ok) return;
    }
    setLoadProgress({ phase: "scanning", message: "正在打开工程目录…", percent: 5 });
    try {
      const picked = await pickDirectoryFromDevice();
      if (!picked) return;
      const root = createVirtualRoot(picked.name || "工程") as unknown as FileSystemDirectoryHandle;
      await importVirtualTree(root, picked.files, { clear: true });
      setVirtualRoot(root);
      setLoadProgress({ phase: "reading", message: "正在载入工程文件…", percent: 30 });
      const device = await detectProjectDevice(root);
      const result = await importProjectDirectory(root, device, setLoadProgress);
      if (result.blocked || !result.project) {
        setDirectoryDiagnostics(result.diagnostics);
        return;
      }
      if (acceptImport(result, root)) {
        rememberName(result.project.description.name || watchfaceDisplayName(result.project));
        setMobileTab("canvas");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setDirectoryDiagnostics([{
        id: createId("directory"),
        severity: "error",
        code: "directory-open-error",
        message: error instanceof Error ? error.message : "无法打开工程目录",
        location: "手机存储",
      }]);
    } finally {
      setLoadProgress(null);
    }
  };

  // ── 继续上次工程（IndexedDB 快照）─────────────────────────────────────────
  const restoreLastProject = async () => {
    setLoadProgress({ phase: "scanning", message: "正在恢复上次工程…", percent: 10 });
    try {
      const root = virtualRoot ?? (await restoreVirtualRoot() as unknown as FileSystemDirectoryHandle | null);
      if (!root) {
        setDirectoryDiagnostics([{
          id: createId("restore"),
          severity: "warning",
          code: "no-restore",
          message: "没有可恢复的上次工程",
          location: "本地工作区",
        }]);
        return;
      }
      if (!(await hasProjectFiles(root))) {
        setDirectoryDiagnostics([{
          id: createId("restore"),
          severity: "warning",
          code: "no-restore",
          message: "本机工作区里没有已保存的工程",
          location: "本地工作区",
        }]);
        return;
      }
      setVirtualRoot(root);
      const device = await detectProjectDevice(root);
      const result = await importProjectDirectory(root, device, setLoadProgress);
      if (result.blocked || !result.project) {
        setDirectoryDiagnostics(result.diagnostics);
        return;
      }
      if (acceptImport(result, root)) {
        rememberName(result.project.description.name || watchfaceDisplayName(result.project));
      }
    } catch (error) {
      setDirectoryDiagnostics([{
        id: createId("restore"),
        severity: "error",
        code: "restore-error",
        message: error instanceof Error ? error.message : "恢复上次工程失败",
        location: "本地工作区",
      }]);
    } finally {
      setLoadProgress(null);
    }
  };

  // ── 导入示例工程：从 APK 资产里读取自造素材（离线，不走网络）─────────────────
  const openDemoProject = async () => {
    setLoadProgress({ phase: "scanning", message: "正在读取内置示例工程…", percent: 15 });
    try {
      const root = createVirtualRoot("示例表盘") as unknown as FileSystemDirectoryHandle;
      const files: { path: string; bytes: Uint8Array }[] = [];
      const readAsset = async (path: string) => {
        const response = await fetch(`./demo/resources/${path}`);
        if (!response.ok) throw new Error(`示例素材缺失：${path}`);
        return new Uint8Array(await response.arrayBuffer());
      };
      const manifest = await fetch("./demo/manifest.xml");
      if (!manifest.ok) throw new Error("内置示例工程缺失（demo/manifest.xml）");
      files.push({ path: "resources/manifest.xml", bytes: new Uint8Array(await manifest.arrayBuffer()) });
      const description = await fetch("./demo/description.xml").catch(() => null);
      if (description?.ok) files.push({ path: "description.xml", bytes: new Uint8Array(await description.arrayBuffer()) });
      const listing = await fetch("./demo/index.json").then((response) => (response.ok ? response.json() : null)).catch(() => null);
      const paths: string[] = Array.isArray(listing) ? listing : [];
      for (const path of paths) files.push({ path: `resources/${path}`, bytes: await readAsset(path) });
      await importVirtualTree(root, files, { clear: true });
      setVirtualRoot(root);
      const device = await detectProjectDevice(root);
      const result = await importProjectDirectory(root, device, setLoadProgress);
      if (result.blocked || !result.project) {
        setDirectoryDiagnostics(result.diagnostics);
        return;
      }
      if (acceptImport(result, root)) {
        rememberName(result.project.description.name || watchfaceDisplayName(result.project));
        setMobileTab("canvas");
      }
    } catch (error) {
      setDirectoryDiagnostics([{
        id: createId("demo"),
        severity: "error",
        code: "demo-error",
        message: error instanceof Error ? error.message : "导入示例工程失败",
        location: "内置示例",
      }]);
    } finally {
      setLoadProgress(null);
    }
  };

  // ── 工程写回手机目录（manifest.xml + resources/ + description.xml）───────────
  const saveProjectToDevice = async () => {
    if (!virtualRoot) return;
    try {
      setLoadProgress({ phase: "reading", message: "正在打包工程文件…", percent: 10 });
      const files = (await readVirtualTree(virtualRoot))
        .filter((entry) => !entry.path.endsWith("resource.bin"))
        .map((entry) => ({ path: entry.path, bytes: entry.data }));
      const saved = await saveTreeToDevice(files);
      if (saved) toast(`已写出 ${saved.count} 个文件到手机目录`);
    } catch (error) {
      setDirectoryDiagnostics([{
        id: createId("save-device"),
        severity: "error",
        code: "save-device-error",
        message: error instanceof Error ? error.message : "保存到手机失败",
        location: "手机存储",
      }]);
    } finally {
      setLoadProgress(null);
    }
  };

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!clean && projectDirectory) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [clean, projectDirectory]);

  // 免责声明倒计时：每秒 +1，到 5 秒才允许点确认。
  useEffect(() => {
    if (disclaimerAccepted) return;
    setDisclaimerElapsed(0);
    const timer = window.setInterval(() => {
      setDisclaimerElapsed((value) => Math.min(DISCLAIMER_READ_SECONDS, value + 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [disclaimerAccepted]);

  const acceptDisclaimer = () => {
    try { localStorage.setItem("horosmith:disclaimer", DISCLAIMER_VERSION); } catch { /* 忽略：下次再弹也没关系 */ }
    setDisclaimerAccepted(true);
  };

  const openRepositoryLink = async () => {
    if (isHostBridgeReady()) {
      try {
        await callHost("ui.openExternal", { url: REPOSITORY_URL }, 8000);
        return;
      } catch {
        // 桥失败退回 window.open / 提示
      }
    }
    const opened = typeof window.open === "function" ? window.open(REPOSITORY_URL, "_blank", "noopener,noreferrer") : null;
    if (!opened) toast(`仓库地址：${REPOSITORY_URL}`);
  };

  /**
   * 修改（HoroSmith 2026-12-07，2.1.1 修订，真机反馈）：返回首页必须二次确认。
   *
   * 以前只有「有未保存修改」时才弹确认，已保存（或自动保存刚落地）时点左上角返回就直接
   * 关掉工程回首页 —— 手机上这个返回键和手势返回离得很近，误触一下就把正在编辑的盘关了。
   * 现在**任何情况下**都先确认；`skipConfirm` 只给已经在别处确认过的入口用。
   */
  const requestCloseProject = async () => {
    const ok = await dialogManager.confirm({
      title: "返回首页？",
      message: clean
        ? "会关闭当前表盘并回到首页。工程已经自动保存，之后可以从首页再打开。"
        : "当前表盘还有未保存的修改，关闭后这些修改会丢失（自动保存可能还没写完）。确定返回首页吗？",
      confirmText: "返回首页",
      cancelText: "继续编辑",
      danger: !clean,
    });
    if (!ok) return;
    await closeProject(true);
  };

  const closeProject = async (skipConfirm = false) => {
    if (!skipConfirm && !clean) {
      const ok = await dialogManager.confirm({
        title: "未保存提示",
        message: "当前项目有未保存的修改，关闭后这些更改将会丢失。确定要关闭项目吗？",
        confirmText: "确定关闭",
        cancelText: "取消",
        danger: true,
      });
      if (!ok) return;
    }
    disposeProjectAssets(project);
    resetProject(project.device);
    setProjectDirectory(null);
    setIsVirtualProject(false);
    setDirectoryDiagnostics([]);
    setDiagnosticsOpen(false);
    setMetricsOpen(false);
    setBoundaryResult(null);
    setBuildOpen(false);
    setXmlEditorOpen(false);
    setXmlDiagnostics([]);
  };

  // dev.6：保存链路（预览图 / IndexedDB / SAF）任何一步卡住，saving 就会一直为真，
  // 于是所有依赖它的按钮变灰且没有提示。这里给每一步加超时，让状态一定能落地。
  const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error(`${label}超过 ${Math.round(ms / 1000)} 秒没有完成。可以先用「编译」直接导出，编译不依赖保存结果。`));
      }, ms);
      promise.then(
        (value) => { window.clearTimeout(timer); resolve(value); },
        (error) => { window.clearTimeout(timer); reject(error); },
      );
    });

  const saveProject = async () => {
    if (saving) return;
    if (!projectDirectory) {
      if (isVirtualProject) {
        void dialogManager.alert({
          title: "内存项目提示",
          message: "当前在 Safari/Firefox 虚拟内存模式下编辑。您可以直接使用右上角的“打包”功能编译导出完整的表盘安装包！",
          type: "info",
        });
      }
      return;
    }

    const currentProject = useEditorStore.getState().project;
    const normalThemes = currentProject.themes.filter((theme) => theme.attrs.type === "normal");
    const targetThemesToCheck = normalThemes.length > 0 ? normalThemes : [currentProject.themes[0]];

    const missingThemes = targetThemesToCheck.filter((theme) => {
      const ref = theme.attrs.preview;
      if (!ref) return true;
      const name = refName(ref);
      const hasImageResource = currentProject.resources.some(
        (r) => r.type === "Image" && (getResourceName(r) === name || r.attrs.src === name)
      );
      if (hasImageResource) return false;
      return !Boolean(currentProject.assets[ref] || currentProject.assets[name]);
    });

    let target = currentProject;
    if (missingThemes.length > 0) {
      const themeNames = missingThemes.map((t) => t.attrs.name || "未命名主题").join("、");
      const ok = await dialogManager.confirm({
        title: "缺少表盘预览图",
        message: `主题「${themeNames}」缺少预览图。\n是否自动生成并保存？`,
        confirmText: "自动生成并保存",
        cancelText: "取消",
      });
      if (!ok) return;

      try {
        const previews = await generateThemePreviews(currentProject, missingThemes.map((t) => t.id)).catch((error) => {
          console.warn("生成主题预览图失败，已跳过：", error);
          return [] as ThemePreviewImage[];
        });
        if (previews.length > 0) {
          if (projectDirectory) {
            await writeThemePreviewDirectory(projectDirectory, previews);
          }
          target = applyThemePreviews(currentProject, previews);
          useEditorStore.setState({ project: target });
        }
      } catch (error) {
        console.warn("生成预览图发生错误：", error);
      }
    }

    setSaving(true);
    try {
      await withTimeout(saveProjectPreviewAssets(projectDirectory, target), 45_000, "写入预览素材");
      await withTimeout(saveProjectDirectory(projectDirectory, target), 45_000, "写入工程文件");
      await withTimeout(flushVirtualFs(), 20_000, "提交本机存储");
      setParseDiagnostics(parseDiagnostics.filter((entry) => entry.code !== "missing-description"));
      markSaved();
      rememberName(target.description.name || watchfaceDisplayName(target));
    } catch (error) {
      void dialogManager.alert({
        title: "保存失败",
        message: error instanceof Error ? error.message : "保存项目时发生未知错误",
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  /**
   * 新增（HoroSmith 2026-12-06，dev.8）：自动保存。
   *
   * 用户反馈「退出应用再打开，点继续上次工程，画布会重置（导入素材还在）」。
   * 根因：dev.7 及更早只有手动「保存」才写 `resources/manifest.xml`，而导入素材时
   * 图片文件是即时写进 resources/ 的 —— 于是恢复时素材在、画布还是上次保存（常常是新建时的空白）。
   * 现在改动停下 1.2 秒就写一次 manifest.xml + description.xml，并在退到后台 / 退出前补一次。
   * 不弹任何对话框、不生成预览块（预览仍由「保存」和编译流程负责）。
   */
  const autoSaveRunning = useRef(false);
  const autoSave = useCallback(async (): Promise<void> => {
    if (!projectDirectory || autoSaveRunning.current) return;
    const state = useEditorStore.getState();
    if (state.savedRevision === state.contentRevision) return;
    autoSaveRunning.current = true;
    try {
      await saveProjectDirectory(projectDirectory, state.project);
      // 预览块也要落盘：编译面板会在内存里补齐 464×464 预览并写进 manifest，
      // 只写 manifest 不写图的话，下次「继续上次工程」会报「找不到文件 _preview/…」。
      await saveProjectPreviewAssets(projectDirectory, state.project);
      await flushVirtualFs();
      markSaved();
    } catch (error) {
      console.warn("自动保存失败：", error);
      toast("自动保存失败，请手动点保存");
    } finally {
      autoSaveRunning.current = false;
    }
  }, [projectDirectory, markSaved]);

  useEffect(() => {
    if (!(projectDirectory || isVirtualProject) || !projectDirectory || clean || saving) return;
    const timer = window.setTimeout(() => { void autoSave(); }, 1200);
    return () => window.clearTimeout(timer);
  }, [contentRevision, isVirtualProject, projectDirectory, clean, saving, autoSave]);

  // 切到后台 / 页面卸载时补一次，避免「直接划掉应用」丢最后几步操作。
  useEffect(() => {
    const flush = () => { void autoSave(); };
    const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
    };
  }, [autoSave]);

  /**
   * 新增（dev.8）：返回手势交给 Web 层逐级处理。
   * 宿主（MainActivity.handleBackPressed）先问这里，返回 true 表示这次返回已被消费；
   * 返回 false 时宿主弹「退出编辑」二次确认 —— 不再一按返回就直接退出应用。
   */
  /**
   * 新增（HoroSmith 2026-12-07，2.1.1 修订）：把工程里的自定义字体注册进文档，预览才能用它渲染。
   * 依赖用签名串做去重：工程资产对象每次编辑都会换新引用，直接依赖会反复重载字体。
   */
  const customFontSignature = useMemo(() => {
    const mapping = project.description?.editorFonts ?? "";
    const fontAssets = Object.keys(project.assets).filter((path) => isCustomFontAsset({ path })).sort();
    return `${mapping}\u0000${fontAssets.join(",")}`;
  }, [project.description?.editorFonts, project.assets]);
  const [fontRevision, setFontRevision] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void preloadCustomFonts(project).then(() => {
      // 字体注册是异步的：解析完工程后要再渲染一次，预览才用上用户字体。
      if (!cancelled) setFontRevision((value) => value + 1);
    });
    return () => { cancelled = true; };
    // 只在「字体选择 / 字体文件」变化时重建映射
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customFontSignature]);
  void fontRevision;

  const backHandlerRef = useRef<() => boolean>(() => false);
  useEffect(() => {
    backHandlerRef.current = () => {
      if (helpOpen) { setHelpOpen(false); return true; }
      if (donationOpen) { setDonationOpen(false); return true; }
      if (aboutOpen) { setAboutOpen(false); return true; }
      if (xmlEditorOpen) { setXmlEditorOpen(false); return true; }
      if (deployOpen) { setDeployOpen(false); return true; }
      if (buildOpen) { setBuildOpen(false); return true; }
      if (boundaryResult) { setBoundaryResult(null); return true; }
      if (devicePickerOpen) { setDevicePickerOpen(false); return true; }
      if (addResourceOpen) { setAddResourceOpen(false); return true; }
      if (quickAddOpen) { setQuickAddOpen(false); return true; }
      if (moreOpen) { setMoreOpen(false); return true; }
      if (metricsOpen) { setMetricsOpen(false); return true; }
      if (diagnosticsOpen) { setDiagnosticsOpen(false); return true; }
      if (propsOpen) { setPropsOpen(false); return true; }
      if ((projectDirectory || isVirtualProject) && mobileTab !== "canvas") { setMobileTab("canvas"); return true; }
      if (selection.kind !== "project") { setSelection({ kind: "project" }); return true; }
      return false;
    };
  });

  useEffect(() => {
    const holder = window as unknown as {
      __horosmithHandleBack?: () => boolean;
      __horosmithBeforeExit?: () => void;
    };
    holder.__horosmithHandleBack = () => backHandlerRef.current();
    holder.__horosmithBeforeExit = () => { void autoSave(); };
    return () => {
      delete holder.__horosmithHandleBack;
      delete holder.__horosmithBeforeExit;
    };
  }, [autoSave]);

  const openXmlEditor = () => {
    setXmlDraft(serializeManifest(project));
    setXmlDiagnostics([]);
    setXmlEditorOpen(true);
  };


  /**
   * 导出总入口。
   *
   * 新增（2.0.0-dev.25）：导出前二次确认。
   * 以前点「导出」直接进编译面板，面板编译成功就会自动写「下载/制作表盘导出/resource.bin」，
   * 误触一下就可能覆盖掉上一次的产物、也没有任何「要写到哪」的提示。现在先把目标位置和
   * 覆盖行为讲清楚，用户点「开始导出」才进面板；取消则什么都不做。
   */
  const handleBuild = async () => {
    const ok = await dialogManager.confirm({
      title: "确认导出表盘文件",
      message:
        `将把当前表盘编译成 ${exportFileNameOf(useEditorStore.getState().project)}，并写入「文件管理 → 下载 → 制作表盘导出」。\n` +
        "同名文件会被覆盖，已经导出的其它文件不受影响。文件名可在「属性 → 项目属性」里改。",
      confirmText: "开始导出",
      cancelText: "取消",
    });
    if (!ok) return;
    // dev.6：这里是「点了没反应」的现场。以前 saving 为真就直接 return，
    // 而 saving 卡住时按钮又是 disabled，用户点到的其实是一个死按钮。
    // 现在无条件打开面板：面板自己会显示分步进度，保存与否都不再阻断编译。
    try {
      console.info("[build] 打开编译面板", { saving, errorCount });
      if (saving) toast("工程正在保存，编译面板已打开；编译不依赖保存结果");
      setBuildOpen(true);
    } catch (error) {
      void dialogManager.alert({
        title: "无法打开编译面板",
        message: error instanceof Error ? error.message : String(error),
        type: "error",
      });
    }
  };

  const hasActiveProject = Boolean(projectDirectory || isVirtualProject);

  useEffect(() => {
    const baseTitle = `Vela 表盘编辑器 v${PROJECT_EDITOR_VERSION}`;
    if (!hasActiveProject) {
      document.title = baseTitle;
      return;
    }
    const projectName = project.description.name || watchfaceDisplayName(project);
    document.title = `${projectName} · ${baseTitle}`;
  }, [hasActiveProject, project]);

  useKeyboardShortcuts({
    onSave: () => {
      if (!clean && !saving) void saveProject();
    },
    onUndo: () => {
      if (history.length > 0) undo();
    },
    onRedo: () => {
      if (future.length > 0) redo();
    },
    onNudge: (dx, dy) => {
      if (selection.kind !== "layout") return;
      const theme = project.themes.find((t) => t.id === selection.themeId);
      const layout = theme?.layouts.find((l) => l.id === selection.layoutId);
      if (!layout) return;
      const currentX = Number(layout.attrs.x || 0);
      const currentY = Number(layout.attrs.y || 0);
      updateLayout(selection.themeId, selection.layoutId, {
        x: String(currentX + dx),
        y: String(currentY + dy),
      });
    },
    onDelete: () => {
      if (selection.kind !== "layout") return;
      removeLayout(selection.themeId, selection.layoutId);
    },
    onDuplicate: () => {
      if (selection.kind !== "layout") return;
      duplicateLayout(selection.themeId, selection.layoutId);
    },
    disabled: !hasActiveProject,
  });

  // 新增（2.1.1 修订）：首次启动的强制免责声明页；未接受前一直覆盖在最上层。
  const disclaimerGate = disclaimerAccepted ? null : (
    <DisclaimerGate
      elapsed={disclaimerElapsed}
      onAccept={acceptDisclaimer}
      onOpenRepository={() => { void openRepositoryLink(); }}
    />
  );

  if (!hasActiveProject) {
    return (
      <>
        {disclaimerGate}
        <StartScreen
          restoring={restoringDirectory || (!workspaceReady && !bootBusy)}
          busyMessage={loadProgress?.message ?? bootBusy}
          diagnostics={directoryDiagnostics}
          lastProjectName={lastProjectName}
          onNewProject={() => setDevicePickerOpen(true)}
          onOpenDevice={() => { void openProjectFromDevice(); }}
          onRestoreLast={() => { void restoreLastProject(); }}
          onOpenDemo={() => { void openDemoProject(); }}
          onOpenHelp={() => setHelpOpen(true)}
        />
        <DevicePickerSheet
          open={devicePickerOpen}
          onClose={() => setDevicePickerOpen(false)}
          onPick={(device) => {
            setDevicePickerOpen(false);
            rememberDevice(device);
            void startNewBlankProject(device);
          }}
        />
        <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
        <ModalDialogHost />
      </>
    );
  }

  const firstTheme = project.themes[0];
  const firstThemePreviewUrl = getThemePreviewUrl(project, firstTheme);

  return (
    <div className="app-shell">
      {disclaimerGate}
      <MobileTopBar
        projectName={project.description.name || watchfaceDisplayName(project)}
        deviceLabel={getDeviceProfile(project.device).label}
        dirty={!clean}
        saving={saving}
        canUndo={history.length > 0}
        canRedo={future.length > 0}
        onOpenProject={() => { setSelection({ kind: "project" }); setPropsOpen(true); }}
        onBack={() => { void requestCloseProject(); }}
        onUndo={undo}
        onRedo={redo}
        onSave={() => { void saveProject(); }}
        onMore={() => setMoreOpen(true)}
      />
      <header className="topbar">
        {/* 左区：项目身份、编辑XML、保存项目、编译BIN与关闭项目 */}
        <div className="topbar-left">
          <button
            type="button"
            className={`topbar-project-capsule${isProjectSelected ? " is-active" : ""}`}
            onClick={() => setSelection({ kind: "project" })}
            aria-pressed={isProjectSelected}
            title={`${project.description.name || watchfaceDisplayName(project)} · ${getDeviceProfile(project.device).label}，点击编辑项目属性`}
          >
            <span className="capsule-preview-thumb" aria-hidden="true">
              {firstThemePreviewUrl ? (
                <img
                  src={firstThemePreviewUrl}
                  alt=""
                  className="capsule-preview-img"
                />
              ) : (
                <AppIcon size={24} />
              )}
            </span>
            <span className="topbar-project-details">
              <span className="capsule-project-name">{project.description.name || watchfaceDisplayName(project)}</span>
              <span className="capsule-device-name">{getDeviceProfile(project.device).label}</span>
            </span>
          </button>

          <div className="topbar-divider" />

          <button
            type="button"
            className="topbar-xml-btn"
            onClick={openXmlEditor}
            title="查看与编辑 manifest.xml 源码"
          >
            <FileCode2 size={14} />
            <span>编辑XML</span>
          </button>

          <button
            type="button"
            className={`topbar-save-btn${!clean ? " is-dirty" : ""}`}
            disabled={saving || clean}
            onClick={saveProject}
            title={saving ? "正在保存项目" : clean ? "所有修改均已保存 (Ctrl+S)" : "有未保存修改，点击保存项目 (Ctrl+S)"}
          >
            {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
            <span>{saving ? "保存中" : "保存项目"}</span>
          </button>

          <button
            type="button"
            className="topbar-save-btn"
            disabled={saving}
            onClick={() => {
              if (!isHostBridgeReady()) {
                toast("浏览器调试模式：工程已自动保存在本机 IndexedDB");
                return;
              }
              void saveProjectToDevice();
            }}
            title="把 manifest.xml + resources/ 写到手机上的工程目录（SAF）"
          >
            <FolderOpen size={14} />
            <span>存到手机</span>
          </button>

          <div className="topbar-divider" />

          <button
            type="button"
            className="build-action-btn"
            onClick={handleBuild}
            title={
              errorCount > 0
                ? "打开编译面板；面板会先列出阻断错误"
                : "打开编译打包面板（不需要先保存）"
            }
          >
            <Code2 size={14} />
            <span>编译BIN</span>
          </button>

          <div className="topbar-divider" />

          <button
            type="button"
            className="topbar-close-btn"
            disabled={saving}
            onClick={() => { void requestCloseProject(); }}
            title="关闭当前项目"
          >
            <FolderX size={14} />
            <span>关闭项目</span>
          </button>
        </div>

        {/* 中间：撤销与重做 */}
        <div className="topbar-center">
          <div className="topbar-history-capsule" role="group" aria-label="历史操作">
            <button
              type="button"
              className="history-btn"
              disabled={history.length === 0}
              onClick={undo}
              title="撤销 (Ctrl+Z)"
              aria-label="撤销"
            >
              <Undo2 size={16} />
            </button>
            <div className="history-divider" aria-hidden="true" />
            <button
              type="button"
              className="history-btn"
              disabled={future.length === 0}
              onClick={redo}
              title="重做 (Ctrl+Y)"
              aria-label="重做"
            >
              <Redo2 size={16} />
            </button>
          </div>
        </div>

        {/* 右区：调试工具与项目诊断 */}
        <div className="topbar-right">
          <button
            type="button"
            className="topbar-deploy-btn"
            onClick={() => setDeployOpen(true)}
            title="打开模拟器部署面板（将编译生成的 resource.bin 推送到手表模拟器）"
          >
            <Smartphone size={14} />
            <span>部署到模拟器</span>
          </button>

          <div className="topbar-divider" />

          <PreviewBackgroundDropdown />

          <button
            type="button"
            className={`topbar-metrics-btn${metricsOpen || overrideCount > 0 ? " is-active" : ""}`}
            onClick={() => setMetricsOpen((prev) => !prev)}
            aria-expanded={metricsOpen}
            title={overrideCount > 0 ? `模拟数据 (已自定义 ${overrideCount} 项)` : "统一编辑模拟数据"}
          >
            <Activity size={14} className="metrics-icon" />
            <span>模拟数据</span>
            {overrideCount > 0 ? <span className="topbar-metrics-badge">{overrideCount}</span> : null}
          </button>

          {/* 诊断在最右边 */}
          <button
            type="button"
            className={`build-health-btn${diagnosticsOpen ? " is-active" : ""}${errorCount > 0 ? " is-error" : warningCount > 0 ? " is-warning" : " is-clean"}`}
            onClick={() => setDiagnosticsOpen((prev) => !prev)}
            aria-expanded={diagnosticsOpen}
            title={
              diagnosticsOpen
                ? "关闭项目诊断"
                : errorCount > 0
                ? `发现 ${errorCount} 个阻断错误，点击查看并修复`
                : warningCount > 0
                ? `发现 ${warningCount} 个潜在警告，点击查看`
                : "项目质量良好，点击查看诊断详情"
            }
          >
            {errorCount ? <AlertTriangle size={13} /> : <ShieldCheck size={13} />}
            <span>{errorCount ? `${errorCount} 错误` : warningCount ? `${warningCount} 警告` : "良好"}</span>
          </button>
        </div>
      </header>

      <main
        className={`workspace mobile-tab-${mobileTab}${propsOpen && isMobile ? " is-props-open" : ""}${sidebarResizing || inspectorResizing ? " is-resizing" : ""}`}
        style={{
          "--sidebar-w": `${sidebarWidth}px`,
          "--inspector-w": `${inspectorWidth}px`,
        } as React.CSSProperties}
      >
        <Sidebar
          projectDirectory={projectDirectory}
          isMobile={isMobile}
          tabRequest={sidebarTabRequest}
          onOpenAsset={openAssetInspector}
        />
        <div className="sidebar-resizer" onPointerDown={startSidebarResize} title="拖动调整左侧栏宽度" />
        <CanvasStage projectDirectory={projectDirectory} onRequestAdd={(mode) => openQuickAdd(mode === "image" ? "image" : "types")} />
        <div className="inspector-resizer" onPointerDown={startInspectorResize} title="拖动调整属性栏宽度" />
        <div className="inspector-sheet-host">
          <div className="inspector-sheet-handle" aria-hidden="true">
            <span />
            <button type="button" className="inspector-sheet-close" onClick={() => setPropsOpen(false)} aria-label="收起属性面板">收起</button>
          </div>
          <Inspector projectDirectory={projectDirectory} />
        </div>
      </main>

      {propsOpen && isMobile ? <div className="inspector-sheet-scrim" role="presentation" onClick={() => setPropsOpen(false)} /> : null}

      <MobileDock
        tab={mobileTab}
        onChange={handleMobileTab}
        propsOpen={propsOpen}
        onToggleProps={() => {
          // 新增（HoroSmith 2026-12-10）：这里原来是个"没选中就变灰"的死按钮。
          // 现在：已打开 → 收起；选中画布元素 → 打开这个元素的属性（而不是布局坐标）；
          // 什么都没选 → 打开表盘信息。任何一种都有反馈。
          if (propsOpen) {
            setPropsOpen(false);
            return;
          }
          if (selection.kind === "layout") {
            const theme = project.themes.find((entry) => entry.id === selection.themeId);
            const layout = theme?.layouts.find((entry) => entry.id === selection.layoutId);
            const resource = layout
              ? project.resources.find((entry) => `@${entry.attrs.name}` === layout.attrs.ref)
              : undefined;
            if (resource) {
              setSelection({ kind: "resource", resourceId: resource.id });
              setPropsOpen(true);
              return;
            }
          }
          if (selection.kind !== "project") setSelection({ kind: "project" });
          setPropsOpen(true);
        }}
        onQuickAdd={() => openQuickAdd("types")}
        onExport={handleBuild}
      />

      <QuickAddSheet
        open={quickAddOpen}
        projectDirectory={projectDirectory}
        initialView={quickAddInitial}
        onClose={() => setQuickAddOpen(false)}
        onCreated={() => { setMobileTab("canvas"); }}
        onOpenFullList={() => setAddResourceOpen(true)}
        onOpenVideoAtlas={() => setVideoAtlasOpen(true)}
      />

      <MobileMoreSheet
        open={moreOpen}
        items={moreItems}
        onClose={() => setMoreOpen(false)}
        extra={<div className="mv-more-extra"><span>画布背景</span><PreviewBackgroundDropdown /></div>}
      />

      <HelpDialog
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        onAddComponent={() => openQuickAdd("types")}
        onExport={handleBuild}
      />
      <AboutDialog
        open={aboutOpen}
        onClose={() => setAboutOpen(false)}
        onOpenDonation={() => setDonationOpen(true)}
      />
      <DonationDialog open={donationOpen} onClose={() => setDonationOpen(false)} />

      <VideoAtlasDialog
        open={videoAtlasOpen}
        projectDirectory={projectDirectory}
        onClose={() => setVideoAtlasOpen(false)}
      />

      <AddResourceDialog
        open={addResourceOpen}
        onClose={() => setAddResourceOpen(false)}
        onPickVideo={() => setVideoAtlasOpen(true)}
        onPick={(type) => {
          // 修复（dev.9）：Image / ImageArray / File 有必填素材属性，不能再建空壳
          // （否则导出必被 `缺少必填属性 src` / `ImageArray 至少需要一张图片` / `缺少必填属性 filename` 拦住）。
          if (resourceNeedsAsset(type)) {
            void addResourceWithAsset(type, { projectDirectory })
              .then(() => {
                if (type !== "File") setMobileTab("canvas");
                else toast("已创建，可在右侧属性里查看或更换文件");
              })
              .catch((error) => toast(error instanceof Error ? error.message : "添加失败"));
            return;
          }
          if (!componentNeedsDefaultAssets(type)) {
            try {
              addResourceToCanvas(type);
              setMobileTab("canvas");
              toast("已放到画布中心，可在属性里调整");
            } catch (error) {
              toast(error instanceof Error ? error.message : "添加失败");
            }
            return;
          }
          void addComponentWithDefaults(type, { projectDirectory })
            .then(() => {
              setMobileTab("canvas");
              toast("已放到画布中心，并自动配好了所需素材");
            })
            .catch((error) => toast(error instanceof Error ? error.message : "添加失败"));
        }}
      />


      <Suspense fallback={null}>
        {diagnosticsOpen && (
          <DiagnosticsDrawer open={diagnosticsOpen} diagnostics={diagnostics} project={project} onClose={() => setDiagnosticsOpen(false)} />
        )}
        {metricsOpen && (
          <MetricsDrawer open={metricsOpen} onClose={() => setMetricsOpen(false)} />
        )}
        {boundaryResult && (
          <BoundaryDialog result={boundaryResult} onClose={() => setBoundaryResult(null)} />
        )}
        {deployOpen && (
          <DeviceDeployDialog
            open={deployOpen}
            directory={projectDirectory}
            defaultWatchfaceId={project.watchface.id || project.description.pkgName || projectDirectory?.name}
            onClose={() => setDeployOpen(false)}
          />
        )}
        {xmlEditorOpen && (
          <CodeEditorDialog
            open={xmlEditorOpen}
            assetPath="manifest.xml"
            initialContent={xmlDraft}
            diagnostics={xmlDiagnostics}
            onSave={(newContent) => {
              const result = parseManifest(newContent, project.device, project.assets);
              if (result.blocked || !result.project) {
                setXmlDiagnostics(result.diagnostics);
                const firstError = result.diagnostics.find((d) => d.severity === "error")?.message || "XML 解析失败，请检查语法";
                throw new Error(firstError);
              }
              result.project.description = { ...project.description };
              loadProject(result.project, result.diagnostics, false);
              setXmlDraft(newContent);
              setXmlDiagnostics([]);
            }}
            onClose={() => {
              setXmlEditorOpen(false);
              setXmlDiagnostics([]);
            }}
          />
        )}
      </Suspense>
      {buildOpen ? (
        <BuildBinDialog
          open={buildOpen}
          directory={projectDirectory}
          diagnostics={diagnostics}
          onClose={() => setBuildOpen(false)}
        />
      ) : null}
      <ModalDialogHost />
    </div>
  );
}
