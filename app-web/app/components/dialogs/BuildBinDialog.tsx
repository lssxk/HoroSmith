/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-10：
 * 重写编译/导出面板：分步进度与秒表、自动修复、分片导出与写入核对、产物自检、预览纯色兜底、宿主通道显示
 * 上游：vendor/VelaWatchFaceEditor/src/components/dialogs/BuildBinDialog.tsx；改动明细见 app-web/MODIFICATIONS.md。
 */

/**
 * 重写（HoroSmith 2026-12-05，dev.6）：编译 / 导出面板。
 *
 * dev.5 的老毛病：点「编译」什么都不出现。原因不是没实现，而是实现把「必须先保存成功」
 * 当成了前置条件 —— 保存链路（预览图 / IndexedDB / SAF）任何一步卡住，界面就静默不动。
 * 现在这条链路整体去掉：
 *   1. 面板一打开就先渲染「分步进度」，任何一步都有可见状态；
 *   2. 先在内存里补齐普通样式面的预览块，再编译，完全不需要先写盘；
 *   3. Worker 建不起来时自动退回主线程编译；
 *   4. 失败时把错误原文、诊断列表、复制按钮直接摆出来。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, Copy, Download, Loader2, RefreshCw, Smartphone } from "lucide-react";
import { useEditorStore } from "../../store/editorStore";
import { DeviceDeployDialog } from "./DeviceDeployDialog";
import {
  createCompileInput,
  WatchfaceCompileError,
  type CompileProgress,
  type CompileResult,
} from "../../core/compiler";
import { compileWatchfaceSmart } from "../../core/compiler/workerClient";
import { verifyWatchfaceBin } from "../../core/compiler/verify";
import { writeResourceBin } from "../../core/compiler/storage";
import { persistProjectAssets } from "../../core/fs/assetSync";
import { exportFileNameOf } from "../../core/exportName";
import { createId, getDeviceDefinition, type Diagnostic } from "../../core/model";
import { validateProject } from "../../core/validation";
import { repairProject } from "../../core/projectRepair";
import { pruneUnreachableResources } from "../../core/resourceReachability";
import { deleteResourceFile, saveProjectDirectory } from "../../core/projectIO";
import { applyThemePreviews, generateThemePreviews, PREVIEW_MAX_SIDE, type ThemePreviewImage } from "../previewImages";
import { solidColorPng } from "../../core/previewFallback";
import {
  exportBytesToDownloads,
  getStorageState,
  hostBridgeChannel,
  initHostBridge,
  isAndroidWebView,
  isHostBridgeReady,
  requestStorageAccess,
  saveFileToDevice,
  toast,
  type ExportOutcome,
  type StorageState,
} from "../../core/fs/hostBridge";

const STAGE_LABELS: Record<CompileProgress["stage"], string> = {
  prepare: "准备资源图",
  "decode-images": "解析 PNG",
  "encode-resources": "编码资源",
  assemble: "组装 resource.bin",
};

type StepId = "validate" | "preview" | "compile" | "write";
type StepState = "pending" | "active" | "done" | "warn" | "failed";

interface StepView {
  id: StepId;
  label: string;
  state: StepState;
  note?: string;
}

const STEP_LABELS: Record<StepId, string> = {
  validate: "校验项目",
  preview: "补齐样式预览图",
  compile: "编译 resource.bin",
  write: "写入文件",
};

function initialSteps(): StepView[] {
  return (["validate", "preview", "compile", "write"] as StepId[]).map((id) => ({
    id,
    label: STEP_LABELS[id],
    state: "pending",
  }));
}

interface BuildBinDialogProps {
  open: boolean;
  directory: FileSystemDirectoryHandle | null;
  diagnostics: Diagnostic[];
  onClose: () => void;
}

export function BuildBinDialog({ open, directory, diagnostics, onClose }: BuildBinDialogProps) {
  const project = useEditorStore((state) => state.project);
  const [phase, setPhase] = useState<"idle" | "running" | "success" | "error">("idle");
  const [steps, setSteps] = useState<StepView[]>(initialSteps);
  const [headline, setHeadline] = useState("准备开始…");
  const [result, setResult] = useState<CompileResult | null>(null);
  const [failure, setFailure] = useState<{ message: string; diagnostics: Diagnostic[] } | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [fallbackNote, setFallbackNote] = useState<string | null>(null);
  const [repairFixes, setRepairFixes] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [exportedPath, setExportedPath] = useState<string | null>(null);
  const [exportedKind, setExportedKind] = useState<ExportOutcome["kind"] | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [storage, setStorage] = useState<StorageState | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [deployOpen, setDeployOpen] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const autoStarted = useRef(false);
  const startedAt = useRef(0);

  const errorCount = diagnostics.filter((entry) => entry.severity === "error").length;

  const updateStep = useCallback((id: StepId, state: StepState, note?: string) => {
    setSteps((current) => current.map((step) => (step.id === id ? { ...step, state, note } : step)));
  }, []);

  useEffect(() => {
    if (!open) {
      controller.current?.abort();
      controller.current = null;
      setPhase("idle");
      setSteps(initialSteps());
      setHeadline("准备开始…");
      setResult(null);
      setFailure(null);
      setWriteError(null);
      setFallbackNote(null);
      setRepairFixes([]);
      setExporting(false);
      setExportedPath(null);
      setExportedKind(null);
      setExportNote(null);
      setExportProgress(null);
      setElapsedMs(0);
      setDeployOpen(false);
      autoStarted.current = false;
    }
  }, [open]);

  // 计时器：即使某一步耗时很久，界面上的秒数也在动，不会再给人「没反应」的感觉。
  useEffect(() => {
    if (phase !== "running") return;
    const timer = window.setInterval(() => setElapsedMs(Date.now() - startedAt.current), 250);
    return () => window.clearInterval(timer);
  }, [phase]);

  const compileDiagnostic = (message: string, code: string): Diagnostic => ({
    id: createId("compile"),
    severity: "error",
    code,
    message,
    location: "导出",
  });

  /**
   * 新增（dev.9）：存储授权状态。
   * 用户反馈「未申请储存权限，依旧没法保存」：这里把「当前能不能直接写公共下载目录」摆出来，
   * 并在系统设置页返回后自动刷新状态（Android 11+ 的所有文件访问权限只能在设置里打开）。
   */
  const refreshStorage = useCallback(async () => {
    if (!isHostBridgeReady()) return;
    try {
      setStorage(await getStorageState());
    } catch {
      setStorage(null);
    }
  }, []);

  const askStorage = async () => {
    setStorageBusy(true);
    try {
      const result = await requestStorageAccess();
      if (result?.granted) {
        toast("存储权限已授予，可以直接保存到下载目录");
      } else {
        toast("已打开系统授权页：请允许「所有文件访问」，返回后会自动刷新");
      }
      await refreshStorage();
    } catch (error) {
      toast(`申请存储权限失败：${error instanceof Error ? error.message : "未知错误"}`);
    } finally {
      setStorageBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void refreshStorage();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshStorage();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [open, refreshStorage]);

  /**
   * 新增（dev.10）：把文件交给系统保存对话框（SAF）。
   *
   * 实测反馈里最硬的一条是：部分 ROM 不给应用写公共「下载」目录，应用只能退到
   * `/sdcard/Android/data/<包名>/…` —— 而 Android 11+ 的文件管理器根本进不去这个目录，
   * 用户看到「已保存」却永远找不到文件。SAF 保存对话框由用户自己选位置，
   * **不需要任何存储权限**，是唯一在所有权 ROM 上都成立的重活路径。
   */
  const exportToDocument = useCallback(async (bytes: Uint8Array): Promise<boolean> => {
    try {
      const saved = await saveFileToDevice(bytes, exportFileNameOf(useEditorStore.getState().project), "application/octet-stream", {
        onProgress: (ratio) => setExportProgress(ratio),
      });
      if (!saved) return false;
      setExportedPath(saved);
      setExportedKind("document");
      setExportNote("已保存到你在系统对话框里选择的位置（不需要存储权限）");
      toast(`已保存：${saved}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "未知错误";
      setExportNote(`系统保存对话框未完成：${message}`);
      toast(`保存未完成：${message}`);
      return false;
    } finally {
      setExportProgress(null);
    }
  }, []);

  /**
   * 新增（dev.10）：导出总入口。
   *
   * 1. 先直写「下载/制作表盘导出/」（MediaStore，免权限）；
   * 2. 如果宿主只能落到应用专属目录（kind=app，用户看不到），**自动**转系统保存对话框，
   *    不会再出现「提示成功但文件找不到」；
   * 3. 真的失败时把原因留在面板上，并提示用「选择位置保存…」。
   */
  const exportToDownloads = useCallback(async (bytes: Uint8Array): Promise<boolean> => {
    setExporting(true);
    setExportProgress(0);
    setExportNote(null);
    // 修复（dev.10）：端口可能比 React 首帧晚到；先等一次再判定「没有原生桥」。
    // 修复（dev.11）：即使两条通道都没有，也不再直接判失败 —— exportBytesToDownloads 还有
    // data: 下载兜底（宿主 DownloadListener 直接写下载目录），先让它试一遍再说话。
    if (!isHostBridgeReady() && isAndroidWebView() && !(await initHostBridge(1500))) {
      setExportNote("宿主桥未连上：改用系统「下载」通道保存（仍在尝试写下载目录）…");
    }
    try {
      const outcome = await exportBytesToDownloads(bytes, exportFileNameOf(useEditorStore.getState().project), {
        onProgress: (ratio) => setExportProgress(ratio),
      });
      setExportedPath(outcome.path);
      setExportedKind(outcome.kind);
      setExportNote(outcome.note ?? null);
      void refreshStorage();
      if (outcome.kind === "app") {
        // 应用专属目录在 Android 11+ 上用户取不到，直接转成系统对话框保存。
        toast("系统不允许直接写下载目录，正在打开系统保存对话框…");
        setExporting(false);
        setExportProgress(null);
        return await exportToDocument(bytes);
      }
      toast(`已导出到 ${outcome.path}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "未知错误";
      setExportedPath(null);
      setExportedKind(null);
      setExportNote(message);
      toast(`导出失败：${message}。可点「选择位置保存…」用系统对话框`);
      return false;
    } finally {
      setExporting(false);
      setExportProgress(null);
    }
  }, [exportToDocument, refreshStorage]);

  const startBuild = useCallback(async () => {
    if (controller.current) return;
    const abortController = new AbortController();
    controller.current = abortController;
    startedAt.current = Date.now();
    setElapsedMs(0);
    setPhase("running");
    setSteps(initialSteps());
    setResult(null);
    setFailure(null);
    setWriteError(null);
    setFallbackNote(null);
    setRepairFixes([]);
    setHeadline("读取当前工程…");

    try {
      const state = useEditorStore.getState();
      let current = state.project;

      // ⓪ 自动修复：旧版本「添加资源」留下的结构问题（等价于没写的属性 / 误放的布局 / 空的翻译与槽位 / 图集尺寸不齐）
      setHeadline("检查项目…");
      updateStep("validate", "active", "检查历史数据…");
      let repairedCount = 0;
      try {
        const repaired = await repairProject(current);
        if (repaired.fixes.length > 0) {
          current = repaired.project;
          repairedCount = repaired.fixes.length;
          setRepairFixes(repaired.fixes);
          // 修复后的工程要能被自动保存写回磁盘：只换 project 不会变更 contentRevision，
          // 结果下次打开还是坏 manifest，又得再修一遍（并且 _generated 占位图不会落盘）。
          useEditorStore.setState((state) => ({
            project: current,
            contentRevision: state.contentRevision + 1,
          }));
        }
        // 新增（2.1.1）：壁纸裁切改的是素材字节（manifest 里没有尺寸字段），
        // 必须立刻写回工程目录，否则下次打开还是方形旧图。
        // 修复（2.1.1）：JPG/WebP 素材转成 PNG 后同样要落盘，否则下次打开又拿到旧 JPG。
        if (repaired.changedAssets && repaired.changedAssets.length > 0) {
          try {
            await persistProjectAssets(repaired.changedAssets);
          } catch (error) {
            console.warn("修复后的素材写回工程目录失败：", error);
          }
        }
        // 修复（2.1.1）：转码后作废的旧素材文件（`.jpg` 等）从工程目录里删掉，
        // 避免重新打开时素材库里同时出现两份。
        // 顺序很重要：**先把新 manifest 写盘**（内部 src 已指向 .png），写成功才删旧文件 ——
        // 否则中途失败会让磁盘上的 manifest 指向一个已经被删掉的 .jpg。
        if (repaired.removedAssetPaths && repaired.removedAssetPaths.length > 0 && directory) {
          try {
            await saveProjectDirectory(directory, current);
            for (const removedPath of repaired.removedAssetPaths) {
              try {
                await deleteResourceFile(directory, removedPath);
              } catch (error) {
                console.warn(`旧素材 ${removedPath} 删除失败（不影响导出）：`, error);
              }
            }
          } catch (error) {
            console.warn("新 manifest 写盘失败，保留旧素材文件：", error);
          }
        }
      } catch (error) {
        console.warn("自动修复跳过：", error);
      }

      // ① 校验
      updateStep("validate", "active");
      const validationErrors = validateProject(current).filter((entry) => entry.severity === "error");
      if (validationErrors.length > 0) {
        updateStep("validate", "failed", `${validationErrors.length} 个阻断错误`);
        throw new WatchfaceCompileError(
          `项目还有 ${validationErrors.length} 个校验错误，修复后才能导出`,
          validationErrors,
        );
      }
      updateStep("validate", "done", repairedCount > 0 ? `通过（自动修复 ${repairedCount} 处）` : "通过");

      // ② 预览块：直接在内存里补齐，不再要求先写盘
      const missing = current.themes.filter(
        (theme) => theme.attrs.type === "normal" && !theme.attrs.preview,
      );
      if (missing.length > 0) {
        updateStep("preview", "active", `需要生成 ${missing.length} 张`);
        setHeadline(`正在生成 ${missing.length} 张样式预览图…`);
        let previews: ThemePreviewImage[] = [];
        try {
          previews = await generateThemePreviews(current, missing.map((theme) => theme.id));
        } catch (error) {
          previews = [];
          console.warn("生成预览图失败：", error);
        }
        if (previews.length > 0) {
          current = applyThemePreviews(current, previews);
          useEditorStore.setState({ project: current });
        }
        let stillMissing = current.themes.filter(
          (theme) => theme.attrs.type === "normal" && !theme.attrs.preview,
        );
        if (stillMissing.length > 0) {
          // 新增（2026-12-09，2.0.0-dev.12）：预览图生成失败时用纯色兜底，绝不留 0 指针。
          // 实测：预览指针为 0 时手表轮盘会沿用上一个表的缩略图（用户看到的是上一/上上个表的预览）。
          const fallbackSize = Math.min(Math.min(current.canvas.width, current.canvas.height), PREVIEW_MAX_SIDE);
          const fallbacks: ThemePreviewImage[] = [];
          for (const [index, theme] of stillMissing.entries()) {
            const resourceName = `_preview_fallback_${index + 1}`;
            fallbacks.push({
              themeId: theme.id,
              resourceName,
              fileName: `${resourceName}.png`,
              blob: await solidColorPng(fallbackSize, fallbackSize, theme.attrs.bgColor ?? "#000000"),
            });
          }
          current = applyThemePreviews(current, fallbacks);
          useEditorStore.setState({ project: current });
          stillMissing = current.themes.filter(
            (theme) => theme.attrs.type === "normal" && !theme.attrs.preview,
          );
        }
        if (stillMissing.length > 0) {
          updateStep("preview", "failed", `${stillMissing.length} 张预览块缺失`);
          throw new WatchfaceCompileError(
            `${stillMissing.length} 个普通样式面没有预览块；预览指针为 0 时手表会显示上一个表盘的缩略图`,
            [compileDiagnostic("预览块缺失，已阻止导出", "失败")],
          );
        }
        updateStep("preview", "done", previews.length > 0 ? `${previews.length} 张` : "纯色兜底");
      } else {
        updateStep("preview", "done", "已有预览块");
      }

      // ③ 编译
      updateStep("compile", "active");
      setHeadline("正在编译 resource.bin…");
      // 新增（HoroSmith 2026-12-07，2.1.1 修订）：没放到画布上的资源不参与编译。
      // 以前工程里的所有 Image / ImageArray / File 都会编码进 bin —— 用户删掉画布上的图、
      // 或者在素材页试过没摆上去的图，全都占着包体和手表内存。这里只按引用可达性收口，
      // 不改工程本身（用户的素材与资源都还在，随时可以再放回画布）。
      const prunedInput = pruneUnreachableResources(current);
      if (prunedInput.removed.length > 0) {
        const names = prunedInput.removed.slice(0, 6).join("、");
        const more = prunedInput.removed.length > 6 ? ` 等 ${prunedInput.removed.length} 个` : "";
        setRepairFixes((previous) => [
          ...previous,
          `已跳过 ${prunedInput.removed.length} 个没有放到画布上的资源（${names}${more}），不会打进 bin`,
        ]);
      }
      const compiled = await compileWatchfaceSmart(
        createCompileInput(prunedInput.project),
        { device: getDeviceDefinition(current.device) },
        (progress) => {
          if (progress.stage === "prepare") return;
          updateStep(
            "compile",
            "active",
            `${STAGE_LABELS[progress.stage]} ${progress.completed}/${progress.total}`,
          );
        },
        abortController.signal,
        {
          onFallback: (reason) => {
            setFallbackNote(`后台编译不可用（${reason}），已切换到兼容模式继续编译`);
            updateStep("compile", "active", "兼容模式（主线程）编译中…");
          },
        },
      );
      // 新增（2026-12-09，2.0.0-dev.12）：出包前自检 —— 用一个独立解码器把产物再解一遍。
      // dev.11 的字节级 RLE 让 RGBA32 图像解压长度溢出 4 倍，装到手表上直接重启；这类结构错误
      // 在这里就拦下来，绝不落到「下载/制作表盘导出/」。
      const defects = verifyWatchfaceBin(compiled.bytes, getDeviceDefinition(current.device));
      if (defects.length > 0) {
        const shown = defects.slice(0, 5).map((entry) => `${entry.code}@0x${entry.offset.toString(16)}：${entry.message}`);
        updateStep("compile", "failed", `自检发现 ${defects.length} 处结构错误`);
        throw new WatchfaceCompileError(
          `产物自检未通过（${defects.length} 处），已阻止导出：${shown.join("；")}`,
          defects.map((entry) => ({
            id: createId("compile"),
            severity: "error" as const,
            code: entry.code,
            message: entry.message,
            location: `偏移 0x${entry.offset.toString(16)}`,
          })),
        );
      }
      updateStep("compile", "done", `${compiled.size.toLocaleString()} 字节 · 自检通过`);

      // ④ 写入工程目录（失败不算致命，仍可手动导出）
      if (directory) {
        updateStep("write", "active", "写入 resource.bin…");
        try {
          await writeResourceBin(directory, compiled.bytes, abortController.signal);
          updateStep("write", "done", "已写入工程目录");
        } catch (writeFailure) {
          const message = writeFailure instanceof Error ? writeFailure.message : "写入工程目录失败";
          setWriteError(message);
          updateStep("write", "warn", "写入失败，可用「导出到手机」另存");
        }
      } else {
        updateStep("write", "warn", "当前工程没有可写目录，请用「导出到手机」");
      }

      setResult(compiled);
      setHeadline("编译完成");

      // 新增（dev.8）：编译成功后直接写进「下载/制作表盘导出/」，用户不用再点一次、也不弹系统保存框。
      // 修复（dev.10）：直写失败（只能落到应用专属目录）时自动转系统保存对话框，绝不留下「找不到的文件」；
      // 原生桥未连接时给出明确原因（不再静默跳过导出）。
      await exportToDownloads(compiled.bytes);

      setPhase("success");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setPhase("idle");
        setHeadline("已取消");
        return;
      }
      const message = error instanceof Error ? error.message : "构建失败";
      const list = error instanceof WatchfaceCompileError && error.diagnostics.length
        ? error.diagnostics
        : [compileDiagnostic(message, "build-failed")];
      setFailure({ message, diagnostics: list });
      setPhase("error");
      setHeadline("编译失败");
      setSteps((current) =>
        current.map((step) => (step.state === "active" ? { ...step, state: "failed" } : step)),
      );
      console.error("表盘编译失败：", error);
    } finally {
      controller.current = null;
    }
  }, [directory, exportToDownloads, updateStep]);

  useEffect(() => {
    if (!open || autoStarted.current) return;
    autoStarted.current = true;
    void startBuild();
  }, [open, startBuild]);

  if (!open) return null;

  const running = phase === "running";
  // 修复（dev.11）：把「当前走哪条宿主通道」直接摆在面板上，真机排查不用再猜。
  const channel = hostBridgeChannel();
  const channelText = channel === "port"
    ? "WebMessagePort（主通道）"
    : channel === "native"
      ? "JS 接口 VelaNative（兜底通道）"
      : isAndroidWebView()
        ? "未连接（会改用系统「下载」通道保存）"
        : "浏览器调试（没有宿主，走普通下载）";
  const percentage = steps.filter((step) => step.state === "done" || step.state === "warn").length / steps.length;

  /**
   * 重写（dev.8）：默认直接写「下载/制作表盘导出/resource.bin」，不再弹系统保存框。
   * 修复（dev.10）：落到应用专属目录时自动转「系统保存对话框」，见 exportToDownloads。
   */
  const exportToDevice = async () => {
    if (!result) return;
    await exportToDownloads(result.bytes);
  };

  /** 系统保存对话框：不需要任何存储权限，所有 ROM 都可用。 */
  const exportToDeviceAs = async () => {
    if (!result) return;
    await exportToDocument(result.bytes);
  };

  const copyFailure = async () => {
    if (!failure) return;
    const text = [
      failure.message,
      ...failure.diagnostics.map((entry) => `[${entry.location}] ${entry.message}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast("已复制错误信息");
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      try { document.execCommand("copy"); toast("已复制错误信息"); } catch { toast("复制失败，请手动长按选择"); }
      document.body.removeChild(area);
    }
  };

  return (
    <div className="modal-backdrop build-backdrop">
      <section
        className="modal command-dialog build-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="编译 resource.bin"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="build-head">
          <div>
            <strong>{headline}</strong>
            <span>{running ? `已用 ${(elapsedMs / 1000).toFixed(1)} 秒` : exportFileNameOf(project)}</span>
          </div>
          {running ? <Loader2 size={18} className="spin" /> : phase === "success" ? <CheckCircle2 size={18} /> : phase === "error" ? <AlertTriangle size={18} /> : <CircleDashed size={18} />}
        </header>

        {/* 新增（HoroSmith 2026-12-10）：一句人话说明这一步在干什么，新手不用知道"编译"是什么。 */}
        <p className="build-lead">
          {phase === "success"
            ? "表盘文件已生成并保存好，去「文件管理 → 下载 → 制作表盘导出」就能找到。"
            : phase === "error"
              ? "打包时出错了，按下面的提示改完再试一次；你的设计没有丢。"
              : "正在把画布上的设计打包成手表认的 resource.bin 文件，完成后会自动保存到下载目录。"}
        </p>

        {running ? (
          <progress className="build-bar" max={100} value={Math.round(percentage * 100)} />
        ) : null}

        <ol className="build-steps">
          {steps.map((step) => (
            <li key={step.id} className={`build-step is-${step.state}`}>
              <span className="build-step-icon" aria-hidden="true">
                {step.state === "done" ? <CheckCircle2 size={15} />
                  : step.state === "failed" ? <AlertTriangle size={15} />
                    : step.state === "warn" ? <AlertTriangle size={15} />
                      : step.state === "active" ? <Loader2 size={15} className="spin" />
                        : <CircleDashed size={15} />}
              </span>
              <span className="build-step-label">{step.label}</span>
              {step.note ? <span className="build-step-note">{step.note}</span> : null}
            </li>
          ))}
        </ol>

        {fallbackNote ? (
          <div className="command-warning">
            <AlertTriangle size={16} />
            <span>{fallbackNote}</span>
          </div>
        ) : null}

        {result && phase === "success" ? (
          <div className="build-result">
            <strong>编译成功</strong>
            <span>
              {result.size.toLocaleString()} 字节 · {result.faceCount} 个主题 · {result.resourceCount} 个资源
            </span>
            <span>
              普通样式 {project.themes.filter((theme) => theme.attrs.type === "normal").length} 个 ·
              AOD {project.themes.filter((theme) => theme.attrs.type === "AOD").length} 个 ·
              图层 {project.themes.reduce((sum, theme) => sum + theme.layouts.length, 0)} 个
            </span>
            <code>SHA-256 {result.sha256}</code>
          </div>
        ) : null}

        {exporting && exportProgress !== null ? (
          <div className="build-export-progress">
            <progress className="build-bar" max={100} value={Math.round(Math.min(1, exportProgress) * 100)} />
            <small>正在写入文件 {Math.round(Math.min(1, exportProgress) * 100)}%</small>
          </div>
        ) : null}

        {exportedPath ? (
          <div className={`build-exported${exportedKind === "app" ? " is-warning" : ""}`}>
            <CheckCircle2 size={16} />
            <span>
              已保存到 <code>{exportedPath}</code>
              {exportedKind === "downloads" ? "（手机「文件管理 → 下载 → 制作表盘导出」）" : null}
              {exportedKind === "document" ? "（你刚才在系统对话框里选择的位置）" : null}
              {exportedKind === "browser" ? "（系统「下载」通道，通常是 文件管理 → 下载）" : null}
            </span>
            {exportNote ? <small className="build-exported-note">{exportNote}</small> : null}
            {exportedKind === "app" ? (
              <button type="button" className="secondary-button" onClick={() => { void exportToDeviceAs(); }}>
                <span>改用系统对话框保存</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {exportedPath === null && exportNote ? (
          <div className="command-warning">
            <AlertTriangle size={16} />
            <span>导出失败：{exportNote}</span>
            {isHostBridgeReady() ? (
              <button type="button" className="secondary-button" onClick={() => { void exportToDeviceAs(); }}>
                <span>选择位置保存…</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {isAndroidWebView() || isHostBridgeReady() ? (
          <div className={`build-storage${storage?.granted ? " is-granted" : ""}`}>
            <span>
              宿主通道：{channelText}
            </span>
            <span>
              存储权限：
              {storage === null
                ? isHostBridgeReady()
                  ? "检测中…"
                  : "未知（宿主桥没连上，这条查不到）"
                : storage.granted
                  ? "已授予（可直接写下载目录）"
                  : storage.mediaStore
                    ? "未授予（仍会先用 MediaStore 免权限写入；不行就弹系统保存对话框）"
                    : "未授予（会弹系统保存对话框自己选位置）"}
            </span>
            {storage && !storage.granted ? (
              <button type="button" className="secondary-button" onClick={() => { void askStorage(); }} disabled={storageBusy}>
                {storageBusy ? "正在打开…" : "授予存储权限"}
              </button>
            ) : null}
            {storage && !storage.granted ? (
              <small>不授权也能导出：「选择位置保存…」用系统对话框挑位置（不需要存储权限）</small>
            ) : null}
          </div>
        ) : null}

        {phase === "success" && repairFixes.length > 0 ? (
          <div className="build-repair">
            <strong>导出前自动修复了 {repairFixes.length} 处历史问题（不影响你的设计）</strong>
            <ul>
              {repairFixes.map((fix) => <li key={fix}>{fix}</li>)}
            </ul>
          </div>
        ) : null}

        {writeError ? (
          <div className="command-warning">
            <AlertTriangle size={16} />
            <span>编译成功，但写不进工程目录：{writeError}。请用「导出到手机」另存。</span>
          </div>
        ) : null}

        {failure ? (
          <div className="build-failure">
            <div className="build-failure-head">
              <AlertTriangle size={16} />
              <strong>{failure.message}</strong>
            </div>
            <ul>
              {failure.diagnostics.map((entry) => (
                <li key={entry.id}>
                  <code>{entry.location}</code>
                  <span>{entry.message}</span>
                </li>
              ))}
            </ul>
            <button type="button" className="secondary-button" onClick={() => { void copyFailure(); }}>
              <Copy size={14} />
              <span>复制错误信息</span>
            </button>
          </div>
        ) : null}

        {phase === "idle" && errorCount > 0 ? (
          <div className="command-warning">
            <AlertTriangle size={16} />
            <span>项目仍有 {errorCount} 个校验错误</span>
          </div>
        ) : null}

        <footer className="modal-actions">
          <div className="build-actions-left">
            {phase === "success" && result ? (
              <button type="button" className="primary-button" onClick={() => { void exportToDevice(); }} disabled={exporting}>
                <Download size={14} />
                <span>{exporting ? "正在写入下载目录…" : "导出到下载目录"}</span>
              </button>
            ) : null}
            {phase === "success" && result ? (
              <button type="button" className="secondary-button" onClick={() => { void exportToDeviceAs(); }} disabled={exporting}>
                <span>{exporting ? "正在保存…" : "选择位置保存…"}</span>
              </button>
            ) : null}
            {phase === "success" && result ? (
              <button type="button" className="secondary-button" onClick={() => setDeployOpen(true)}>
                <Smartphone size={14} />
                <span>推送到模拟器…</span>
              </button>
            ) : null}
            {phase !== "success" ? (
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  autoStarted.current = true;
                  void startBuild();
                }}
                disabled={running}
              >
                <RefreshCw size={14} />
                <span>{running ? "编译中…" : phase === "error" ? "重新编译" : "开始编译"}</span>
              </button>
            ) : null}
          </div>
          <button className="secondary-button" onClick={onClose} disabled={running}>
            关闭
          </button>
        </footer>
      </section>

      {deployOpen ? (
        <DeviceDeployDialog
          open={deployOpen}
          directory={directory}
          binBytes={result?.bytes}
          defaultWatchfaceId={project.watchface.id || project.description.pkgName || directory?.name}
          onClose={() => setDeployOpen(false)}
        />
      ) : null}
    </div>
  );
}
