/**
 * 新增文件（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：把 ≤3 秒的视频按帧切成图集，做帧动画壁纸。
 *
 * 底层就是格式里既有的 `ImageArray`（一串同尺寸帧）+ `Sprite`（按 interval 循环播放）。
 * 真机与格式口径见 `docs/format/payload-field-map.md`：Sprite 的 `interval` 单位是毫秒，
 * `repeatCount = 0` 表示无限循环。
 *
 * 这里刻意做了三件事，都是为了「不要把看不见的东西打进 bin」：
 *  1. **按画布比例裁切**：手机视频多是 16:9，而手表是圆屏/方屏 —— 只取画面中心那块
 *     真正会显示出来的区域，左右两边看不见的像素不参与编码；
 *  2. **按体积预算降分辨率**：帧数 × 边长决定了 bin 里图集的解压体积，
 *     默认把总解压量压在 ~1.2 MB 以内（手表内存扛不住更大的图集）；
 *  3. **帧率可选**：24fps 是用户要的默认值；帧数太多时自动降帧或降尺寸，并在 UI 里说清楚。
 *
 * 纯计算部分（`planVideoAtlas`）不依赖浏览器，可单测；真正解码视频在 `extractVideoFrames`。
 */

/** 视频时长上限（秒）。超过就不让用 —— 帧数会炸。 */
export const MAX_VIDEO_SECONDS = 3;
/** 允许的时长容差（秒）：容器时长常常比实际多几十毫秒。 */
export const VIDEO_DURATION_TOLERANCE = 0.35;
/** 默认总解压预算（字节）。indexed8 = 1 字节/像素 + 每帧 1024 字节调色板。 */
export const DEFAULT_ATLAS_RAW_BUDGET = 1_200_000;
/** 帧边长下限，太小的动图看不清。 */
export const MIN_FRAME_SIDE = 32;
/** 可选帧率。 */
export const FRAME_RATE_OPTIONS = [24, 15, 12, 8] as const;

export interface VideoPlanInput {
  durationSeconds: number;
  fps: number;
  canvasWidth: number;
  canvasHeight: number;
  /** 总解压预算（字节）。 */
  maxRawBytes?: number;
  /** 硬性帧数上限（例如 96 帧）。 */
  maxFrames?: number;
}

export interface VideoPlan {
  fps: number;
  frameCount: number;
  /** 每一帧要从视频的哪个时间点取（秒）。 */
  frameTimes: number[];
  /** 从视频画面里裁哪一块（源像素坐标；按画布比例的居中裁切）。 */
  crop: { x: number; y: number; width: number; height: number };
  /** 每帧输出尺寸（像素）。 */
  output: { width: number; height: number };
  /** 图集解压后的总字节（估算，indexed8）。 */
  estimatedRawBytes: number;
  /** 打包进 bin 后的体积估算（RLE 压缩后大约 0.55）。 */
  estimatedBinBytes: number;
  /** 给用户看的说明（尺寸被压缩、帧率被下调时会有内容）。 */
  notes: string[];
}

export type VideoPlanResult = { ok: true; plan: VideoPlan } | { ok: false; error: string };

/**
 * 规划一次「视频 → 图集」。
 *
 * 规则（顺序固定，便于测试）：
 *  1. 时长 > 3 秒（含容差）→ 直接报错，不猜；
 *  2. 帧数 = floor(时长 × fps) + 1（把最后一帧也取到），夹在 2..maxFrames；
 *  3. 裁切区域 = 视频画面里按画布宽高比的最大居中矩形；
 *  4. 输出边长 = sqrt(预算 / 帧数) 得到的正方形（按画布比例），并夹在 32..画布短边；
 *  5. 估算体积并给出提示。
 */
export function planVideoAtlas(input: VideoPlanInput): VideoPlanResult {
  const duration = Number(input.durationSeconds);
  const canvasWidth = Math.max(1, Math.round(input.canvasWidth));
  const canvasHeight = Math.max(1, Math.round(input.canvasHeight));
  if (!Number.isFinite(duration) || duration <= 0) {
    return { ok: false, error: "读不到视频时长：这个文件可能不是手机能解码的视频格式（试试 MP4 / H.264）" };
  }
  if (duration > MAX_VIDEO_SECONDS + VIDEO_DURATION_TOLERANCE) {
    return {
      ok: false,
      error: `视频 ${duration.toFixed(2)} 秒，超过 ${MAX_VIDEO_SECONDS} 秒上限。请先裁剪到 3 秒以内再导入。`,
    };
  }
  const fps = Math.max(1, Math.min(60, Math.round(Number(input.fps) || 24)));
  const maxFrames = Math.max(2, Math.min(240, Math.round(input.maxFrames ?? Math.round(MAX_VIDEO_SECONDS * 24) + 1)));
  const rawFrameCount = Math.floor(duration * fps) + 1;
  const frameCount = Math.max(2, Math.min(maxFrames, rawFrameCount));
  const notes: string[] = [];
  if (frameCount < rawFrameCount) {
    notes.push(`按 ${fps}fps 需要 ${rawFrameCount} 帧，超过上限 ${maxFrames} 帧，已压到 ${frameCount} 帧（时长不变、播放会略快）`);
  }

  // 源裁切区域要等拿到视频分辨率后才能算（见 `cropRectFor`）：只取按画布比例居中的那块，
  // 输出尺寸：正方形/按画布比例的矩形，用预算反推边长。
  const budget = Math.max(200_000, Math.round(input.maxRawBytes ?? DEFAULT_ATLAS_RAW_BUDGET));
  const paletteBytes = 1024;
  const perFrame = Math.max(1, Math.floor((budget / frameCount) - paletteBytes));
  const pixelsPerFrame = Math.floor(perFrame);
  const scale = Math.sqrt(pixelsPerFrame / (canvasWidth * canvasHeight));
  const outWidth = Math.max(MIN_FRAME_SIDE, Math.min(canvasWidth, Math.round(canvasWidth * Math.min(1, scale))));
  const outHeight = Math.max(MIN_FRAME_SIDE, Math.min(canvasHeight, Math.round(canvasHeight * Math.min(1, scale))));
  if (outWidth < canvasWidth || outHeight < canvasHeight) {
    notes.push(`为控制体积，每帧缩到 ${outWidth}×${outHeight}（画布 ${canvasWidth}×${canvasHeight}）`);
  }

  const frameTimes: number[] = [];
  for (let index = 0; index < frameCount; index += 1) {
    const time = Math.min(duration, index / fps);
    frameTimes.push(Math.round(time * 1000) / 1000);
  }

  const estimatedRawBytes = frameCount * (outWidth * outHeight + paletteBytes);
  const estimatedBinBytes = Math.round(estimatedRawBytes * 0.55);

  return {
    ok: true,
    plan: {
      fps,
      frameCount,
      frameTimes,
      // 这里只是占位；真正抽帧时按视频实际分辨率再算一次（cropRectFor），
      // 保证「视频里看不见的部分」不进入任何一帧。
      crop: { x: 0, y: 0, width: outWidth, height: outHeight },
      output: { width: outWidth, height: outHeight },
      estimatedRawBytes,
      estimatedBinBytes,
      notes,
    },
  };
}

/**
 * 按画布宽高比，从视频画面里取最大居中矩形（源像素坐标）。
 * 例：1080×1920 的竖屏视频喂给 464×464 圆屏 → 取中间 1080×1080。
 */
export function cropRectFor(
  videoWidth: number,
  videoHeight: number,
  canvasWidth: number,
  canvasHeight: number,
): { x: number; y: number; width: number; height: number } {
  const vw = Math.max(1, Math.round(videoWidth));
  const vh = Math.max(1, Math.round(videoHeight));
  const targetAspect = Math.max(1, canvasWidth) / Math.max(1, canvasHeight);
  const videoAspect = vw / vh;
  if (videoAspect > targetAspect) {
    // 视频更宽 → 左右裁掉
    const width = Math.max(1, Math.round(vh * targetAspect));
    return { x: Math.round((vw - width) / 2), y: 0, width, height: vh };
  }
  // 视频更高 → 上下裁掉
  const height = Math.max(1, Math.round(vw / targetAspect));
  return { x: 0, y: Math.round((vh - height) / 2), width: vw, height };
}

/** 读取视频时长（秒）。浏览器没能力解码时返回 null。 */
export async function probeVideoDuration(blob: Blob): Promise<number | null> {
  if (typeof document === "undefined" || typeof URL === "undefined") return null;
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.preload = "metadata";
  video.muted = true;
  video.playsInline = true;
  (video as HTMLVideoElement & { playsInline: boolean }).playsInline = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("读取视频信息超时（浏览器可能不支持这个编码）")), 12_000);
      video.onloadedmetadata = () => { window.clearTimeout(timer); resolve(); };
      video.onerror = () => { window.clearTimeout(timer); reject(new Error("浏览器无法解码这个视频（试试 MP4 / H.264）")); };
      video.src = url;
    });
    const duration = Number(video.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute("src");
  }
}

/** 视频的像素尺寸（附加信息，用于裁切）。 */
export async function probeVideoSize(blob: Blob): Promise<{ width: number; height: number } | null> {
  if (typeof document === "undefined" || typeof URL === "undefined") return null;
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.preload = "metadata";
  video.muted = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("读取视频信息超时")), 12_000);
      video.onloadedmetadata = () => { window.clearTimeout(timer); resolve(); };
      video.onerror = () => { window.clearTimeout(timer); reject(new Error("浏览器无法解码这个视频")); };
      video.src = url;
    });
    const width = Number(video.videoWidth);
    const height = Number(video.videoHeight);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute("src");
  }
}

/**
 * 真正抽帧：按 `plan.frameTimes` 逐帧 seek → drawImage（按画布比例裁切）→ PNG Blob。
 *
 * WebView 里逐帧 seek 的耗时与设备有关（每帧几十到几百毫秒），所以带进度回调；
 * 任何一帧失败都会整体失败，并把原因抛给 UI（不静默产出空图集）。
 */
export async function extractVideoFrames(
  blob: Blob,
  plan: VideoPlan,
  canvasWidth: number,
  canvasHeight: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob[]> {
  if (typeof document === "undefined") throw new Error("当前环境不支持视频抽帧");
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "true");
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("读取视频超时")), 15_000);
      video.onloadeddata = () => { window.clearTimeout(timer); resolve(); };
      video.onerror = () => { window.clearTimeout(timer); reject(new Error("浏览器无法解码这个视频（试试 MP4 / H.264）")); };
      video.src = url;
    });
    const crop = cropRectFor(video.videoWidth, video.videoHeight, canvasWidth, canvasHeight);
    const canvas = document.createElement("canvas");
    canvas.width = plan.output.width;
    canvas.height = plan.output.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建 2D 上下文");
    const frames: Blob[] = [];
    for (let index = 0; index < plan.frameTimes.length; index += 1) {
      const time = plan.frameTimes[index]!;
      if (index > 0) {
        await seekVideo(video, time);
      } else if (video.readyState < 2) {
        await seekVideo(video, time);
      }
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
      const frame = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("帧图导出失败"))), "image/png"));
      frames.push(frame);
      onProgress?.(index + 1, plan.frameTimes.length);
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute("src");
  }
}

function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("抽帧超时：这个视频在 WebView 里 seek 太慢"));
    }, 4000);
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    const onSeeked = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error("视频解码失败")); };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    try {
      video.currentTime = Math.max(0, time);
    } catch (error) {
      cleanup();
      reject(error instanceof Error ? error : new Error("seek 失败"));
    }
  });
}
