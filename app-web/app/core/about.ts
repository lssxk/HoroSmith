/**
 * 关于页数据（dev.10 新增；dev.14 合规收口）。
 *
 * 数据源**只有一个**：`app/core/about-manifest.json`。
 *   - 构建时 `vite.config.ts` 把它原样输出到 `dist/third-party.json`，随 APK 打进 `assets/app/`，
 *     手机端运行时按需读取（不联网）；
 *   - 同一份 JSON 又被本文件 import 成 `FALLBACK_ABOUT_MANIFEST`，所以「资产读不到」时的兜底
 *     与随包资产**必然一致**（此前是两份手写清单，已经漂移过：兜底少一条、版权行缺失）。
 *
 * 这里只放**可核对的事实**：许可证、仓库地址与版本 tag、包名 / versionCode / minSdk、用途、版权行。
 * 新增或移除依赖时必须同步登记 `app/core/about-manifest.json`（源）与
 * `docs/compliance/external-sources.md`（ADR-09）。
 *
 * 合规口径（dev.14）：本项目随包的字体只有 Noto Sans（OFL-1.1）。MiSans 已整体移除
 * —— 其字体协议禁止再分发字体本体、不可转让且可撤销，与 GPL-3.0 §7 冲突；
 * 表盘格式里的 `fontId`（0–3 = MiSans 系列）只是设备字体编号，由手表侧渲染，不由本 App 分发。
 */
import aboutManifest from "./about-manifest.json";

export const APP_NAME = "HoroSmith";
export const APP_DEVELOPER = "lssxk";
export const APP_COPYRIGHT = "Copyright (C) 2026 lssxk";

/** 本软件自身许可证（GPL-3.0 或更高版本）。 */
export const APP_LICENSE_NAME = "GNU GPL-3.0-or-later";
export const APP_LICENSE_SHORT = "GPL-3.0-or-later";

/** 真实开源仓库（2026-12-06 创建；代码待发布，不改变这里的地址）。 */
export const APP_SOURCE_REPOSITORY = "https://github.com/lssxk/HoroSmith";

/** 对应源码的版本 tag：与 package.json / build.gradle.kts 的版本号一致。 */
export const APP_SOURCE_TAG = "v2.1.0";

/** 关于页展示的「对应源码」地址（GPL §6(d)/§13）。 */
export const APP_SOURCE_URL = `${APP_SOURCE_REPOSITORY}/tree/${APP_SOURCE_TAG}`;

/** 关于页读取的第三方清单文件名（随 APK 打进 assets/app/third-party.json）。 */
export const ABOUT_MANIFEST_FILE = "third-party.json";

export interface ThirdPartyComponent {
  name: string;
  version: string;
  license: string;
  url: string;
  usage: string;
  /** 是否随 APK 分发。 */
  distributed: boolean;
  /** 本项目是否修改过该项目的代码（GPL §5(a) 要求标注）。 */
  modified?: boolean;
  /** 版权行（字体、上游项目必须写，MIT/ISC/Apache 的声明义务靠它）。 */
  copyright?: string;
  note?: string;
}

/**
 * 传递依赖（直接依赖各自的依赖，随 bundle 一起打进 APK 的那些）。
 * 它们没有独立入口文件、只有版权行义务，所以单列一段而不是混进 `components`。
 * 版本以 `app-web/package-lock.json` 实际解析结果为准。
 */
export interface TransitiveDependency {
  name: string;
  version: string;
  license: string;
  /** 版权行（MIT / ISC / Apache 的声明义务靠它）。 */
  copyright?: string;
}

export interface LicenseFileEntry {
  id: string;
  title: string;
  file: string;
  license: string;
  note?: string;
}

export interface AboutManifest {
  app: {
    name: string;
    version: string;
    license: string;
    copyright: string;
    repository: string;
    sourceTag: string;
    sourceUrl: string;
    /** 包名（与 android-host/build.gradle.kts 的 applicationId 一致）。 */
    applicationId: string;
    versionCode: number;
    minSdk: number;
  };
  licenseFiles: LicenseFileEntry[];
  components: ThirdPartyComponent[];
  /** 随包分发的传递依赖（见 `TransitiveDependency`）；发版时必须与 package-lock 同步。 */
  transitiveDependencies: TransitiveDependency[];
  acknowledgements: string[];
}

/** 单一数据源（构建时会同时输出成 `third-party.json` 资产）。 */
export const ABOUT_MANIFEST = aboutManifest as AboutManifest;

/**
 * 内置兜底清单：资产读取失败（离线调试、file:// 打开、宿主拦截）时仍能显示完整署名。
 * 正常路径**不读这个常量**，而是读 `third-party.json`；但它与资产是**同一份 JSON**，不会漂移。
 */
export const FALLBACK_ABOUT_MANIFEST: AboutManifest = ABOUT_MANIFEST;

function isManifest(value: unknown): value is AboutManifest {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<AboutManifest>;
  return (
    typeof candidate.app === "object" &&
    Array.isArray(candidate.components) &&
    candidate.components.length > 0 &&
    Array.isArray(candidate.licenseFiles)
  );
}

/**
 * 读 `third-party.json`；任何失败（404 / 非 JSON / 结构不对 / 无 fetch）都退回内置清单。
 * 页面不联网：这个文件就在 APK 的 assets/app 里。
 */
export async function loadAboutManifest(fetcher: typeof fetch | undefined = typeof fetch === "function" ? fetch : undefined): Promise<AboutManifest> {
  if (!fetcher) return FALLBACK_ABOUT_MANIFEST;
  try {
    const response = await fetcher(ABOUT_MANIFEST_FILE, { cache: "no-cache" });
    if (!response.ok) return FALLBACK_ABOUT_MANIFEST;
    const data: unknown = await response.json();
    if (!isManifest(data)) return FALLBACK_ABOUT_MANIFEST;
    return {
      ...data,
      acknowledgements: Array.isArray(data.acknowledgements) ? data.acknowledgements : FALLBACK_ABOUT_MANIFEST.acknowledgements,
      transitiveDependencies: Array.isArray(data.transitiveDependencies)
        ? data.transitiveDependencies
        : FALLBACK_ABOUT_MANIFEST.transitiveDependencies,
    };
  } catch {
    return FALLBACK_ABOUT_MANIFEST;
  }
}

/** 读许可证全文（随包 licenses/*.txt）；读不到时返回可读的说明而不是空白。 */
export async function loadLicenseText(entry: LicenseFileEntry, fetcher: typeof fetch | undefined = typeof fetch === "function" ? fetch : undefined): Promise<string> {
  if (fetcher) {
    try {
      const response = await fetcher(entry.file, { cache: "no-cache" });
      if (response.ok) {
        const text = await response.text();
        if (text.trim()) return text;
      }
    } catch {
      // 落到下面的说明文本
    }
  }
  return `${entry.title}\n\n许可证全文文件：${entry.file}\n（当前环境读不到该文件；仓库内 app-web/public/${entry.file} 与 APK 资产中均随包提供。）\n`;
}
