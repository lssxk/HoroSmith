/**
 * 新增（HoroSmith 2026-12-08，dev.10）：关于页。
 * 修改（HoroSmith 2026-12-06，dev.14）：真实仓库地址 + 版本 tag、在浏览器打开 / 复制链接、
 * 可滚动许可证全文子页、字体版权行、致谢；第三方清单改读 `third-party.json`。
 * 修改（HoroSmith 2.1.0 补）：新增「传递依赖（随 APK 分发）」段 —— 直接依赖的依赖（@lezer/*、
 * style-mod 等）也要履行 MIT/ISC 的版权行声明义务，数据源仍是 `about-manifest.json`。
 *
 * 需求（用户原话）：右上角三点菜单里新增「关于」页面，说明
 * ① 本软件的开源协议；② 使用的开源仓库；③ 本软件开源仓库地址；④ 开发者 lssxk；
 * 并在页面右下角放一个捐赠按钮。
 *
 * 合规依据见 docs/ui-design.md §6（GPL-3.0 §4/§5/§15 的展示义务）：
 * 许可证全文、上游署名 + 「已修改」、字体版权行、无担保声明都必须离线可读。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, Gift, ScrollText, X } from "lucide-react";
import { AppIcon } from "../AppIcon";
import { PROJECT_EDITOR_VERSION } from "../../core/model";
import {
  ABOUT_MANIFEST_FILE,
  APP_COPYRIGHT,
  APP_DEVELOPER,
  APP_LICENSE_NAME,
  APP_SOURCE_TAG,
  APP_SOURCE_URL,
  FALLBACK_ABOUT_MANIFEST,
  loadAboutManifest,
  loadLicenseText,
  type AboutManifest,
  type LicenseFileEntry,
} from "../../core/about";
import { callHost, isHostBridgeReady } from "../../core/fs/hostBridge";

export interface AboutDialogProps {
  open: boolean;
  onClose: () => void;
  onOpenDonation: () => void;
}

type AboutView = "main" | "licenses" | "license";

/** 复制到剪贴板：优先 Clipboard API，失败时退回隐藏 textarea。 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 落到 execCommand
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** 在系统浏览器打开（WebView 没有 INTERNET 权限，外链必须交给系统浏览器）。 */
async function openInBrowser(url: string): Promise<void> {
  if (isHostBridgeReady()) {
    try {
      await callHost("ui.openExternal", { url }, 8000);
      return;
    } catch {
      // 桥失败再退回 window.open（桌面浏览器调试）
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export function AboutDialog({ open, onClose, onOpenDonation }: AboutDialogProps) {
  const [manifest, setManifest] = useState<AboutManifest>(FALLBACK_ABOUT_MANIFEST);
  const [view, setView] = useState<AboutView>("main");
  const [activeLicense, setActiveLicense] = useState<LicenseFileEntry | null>(null);
  const [licenseText, setLicenseText] = useState("");
  const [licenseLoading, setLicenseLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const licenseCache = useRef(new Map<string, string>());

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void loadAboutManifest().then((next) => {
      if (alive) setManifest(next);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setView("main");
      setActiveLicense(null);
      setLicenseText("");
      setCopied(false);
    }
  }, [open]);

  const distributed = useMemo(() => manifest.components.filter((entry) => entry.distributed), [manifest]);
  const buildOnly = useMemo(() => manifest.components.filter((entry) => !entry.distributed), [manifest]);
  const fonts = useMemo(
    () => manifest.components.filter((entry) => /Noto Sans/i.test(entry.name)),
    [manifest],
  );

  if (!open) return null;

  const openLicense = (entry: LicenseFileEntry) => {
    setActiveLicense(entry);
    setView("license");
    const cached = licenseCache.current.get(entry.file);
    if (cached) {
      setLicenseText(cached);
      setLicenseLoading(false);
      return;
    }
    setLicenseText("");
    setLicenseLoading(true);
    void loadLicenseText(entry).then((text) => {
      licenseCache.current.set(entry.file, text);
      setLicenseText(text);
      setLicenseLoading(false);
    });
  };

  const title = view === "main" ? "关于" : view === "licenses" ? "许可证全文" : activeLicense?.title ?? "许可证";

  return (
    <div className="about-sheet-backdrop" role="presentation" onPointerDown={onClose}>
      <section
        className="about-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="关于"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="about-head">
          <span className="mv-sheet-grip" aria-hidden="true" />
          {view !== "main" ? (
            <button
              type="button"
              className="mv-icon-btn"
              onClick={() => {
                if (view === "license") setView("licenses");
                else setView("main");
              }}
              aria-label="返回"
            >
              <ArrowLeft size={18} />
            </button>
          ) : null}
          <h2>{title}</h2>
          <button type="button" className="mv-icon-btn" onClick={onClose} aria-label="关闭关于页">
            <X size={18} />
          </button>
        </header>

        {view === "main" ? (
          <div className="about-body">
            <div className="about-hero">
              <AppIcon size={52} />
              <div className="about-hero-text">
                <strong>表盘编辑器</strong>
                <span>小米 vela 表盘资源包编辑器 · v{PROJECT_EDITOR_VERSION}</span>
                <span>开发者：{APP_DEVELOPER}</span>
                <span>{APP_COPYRIGHT}</span>
                <span className="about-app-info">
                  包名 {manifest.app.applicationId} · versionCode {manifest.app.versionCode} · minSdk {manifest.app.minSdk}
                </span>
              </div>
            </div>

            <section className="about-section">
              <h3>开源协议</h3>
              <span className="about-license-badge">{APP_LICENSE_NAME}</span>
              <p>
                本软件是自由软件，以 GNU GPL-3.0 或更高版本发布：可以自由使用、修改和再分发；
                再分发时必须保留同一许可证，并提供对应的源代码。
              </p>
              <p>
                本程序不提供任何担保。产品基座 VelaWatchFaceEditor 同样以 GPL-3.0 发布，
                本项目对其进行了修改，修改记录见随源码提供的 MODIFICATIONS.md 与每个改动文件头部的「修改自 VelaWatchFaceEditor」声明。
              </p>
              <button type="button" className="about-link-btn" onClick={() => setView("licenses")}>
                <ScrollText size={15} />
                <span>查看许可证全文（{manifest.licenseFiles.length} 份）</span>
              </button>
            </section>

            <section className="about-section">
              <h3>本软件开源仓库</h3>
              <code className="about-source">{manifest.app.repository}</code>
              <code className="about-source">{manifest.app.sourceUrl}</code>
              <span className="about-repo-note">
                对应源码版本 tag：{manifest.app.sourceTag || APP_SOURCE_TAG}（与 package.json / build.gradle.kts 的版本号一致）
              </span>
              <div className="about-link-row">
                <button
                  type="button"
                  className="about-link-btn"
                  onClick={() => void openInBrowser(manifest.app.sourceUrl || APP_SOURCE_URL)}
                >
                  <ExternalLink size={15} />
                  <span>在浏览器打开</span>
                </button>
                <button
                  type="button"
                  className="about-link-btn"
                  onClick={() => {
                    void copyText(manifest.app.sourceUrl || APP_SOURCE_URL).then((ok) => {
                      setCopied(ok);
                      window.setTimeout(() => setCopied(false), 1600);
                    });
                  }}
                >
                  <span>{copied ? "已复制" : "复制链接"}</span>
                </button>
              </div>
            </section>

            <section className="about-section">
              <h3>使用的开源仓库（随 APK 分发）</h3>
              <ul className="about-repos">
                {distributed.map((project) => (
                  <li className="about-repo" key={`${project.name}-${project.url}`}>
                    <div className="about-repo-top">
                      <strong>{project.name}</strong>
                      <small>{project.license}</small>
                    </div>
                    <span>{project.usage}</span>
                    <code>{project.url}</code>
                    {project.version ? <span className="about-repo-version">版本 {project.version}</span> : null}
                    {project.copyright ? <span className="about-repo-copyright">{project.copyright}</span> : null}
                    {project.modified || project.note ? (
                      <span className="about-repo-note">
                        {project.modified ? "已修改 · " : ""}
                        {project.note ?? ""}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>

            <section className="about-section">
              <h3>传递依赖（随 APK 分发）</h3>
              <ul className="about-repos about-repos-compact">
                {manifest.transitiveDependencies.map((dep) => (
                  <li className="about-repo" key={`${dep.name}-${dep.version}`}>
                    <div className="about-repo-top">
                      <strong>{dep.name}</strong>
                      <small>{dep.license}</small>
                    </div>
                    <span>版本 {dep.version}</span>
                    {dep.copyright ? <span className="about-repo-copyright">{dep.copyright}</span> : null}
                  </li>
                ))}
              </ul>
              <p className="about-font-note">
                以上是「使用的开源仓库」各自的依赖（没有独立入口，但会一起打进 APK）。
                MIT / ISC 许可证要求随分发保留其版权行，所以逐条列出；
                版本与完整依赖树以随源码提供的 package-lock.json 为准。
              </p>
            </section>

            <section className="about-section">
              <h3>构建期依赖（不随 APK 运行）</h3>
              <ul className="about-repos about-repos-compact">
                {buildOnly.map((project) => (
                  <li className="about-repo" key={`${project.name}-${project.url}`}>
                    <div className="about-repo-top">
                      <strong>{project.name}</strong>
                      <small>{project.license}</small>
                    </div>
                    <span>
                      版本 {project.version} · {project.usage}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="about-section">
              <h3>内置字体与版权行</h3>
              {fonts.map((font) => (
                <p className="about-font-line" key={font.name}>
                  <strong>{font.name}</strong>
                  <span>
                    {font.license} · {font.version}
                  </span>
                  <span>{font.copyright}</span>
                </p>
              ))}
              <p className="about-font-note">
                本项目随包字体只有 Noto Sans（OFL-1.1），未使用 Reserved Font Name，字体文件未改编。
                表盘字体项（fontId 0–3 的 MiSans 系列、5 的 Noto Sans）只是写进 resource.bin 的设备字体编号，
                由手表用自带字体渲染，App 不随包分发任何厂商字体。
              </p>
              <button
                type="button"
                className="about-link-btn"
                onClick={() => {
                  const entry = manifest.licenseFiles.find((item) => item.id === "noto-ofl");
                  if (entry) openLicense(entry);
                }}
              >
                <ScrollText size={15} />
                <span>阅读 Noto Sans OFL 全文</span>
              </button>
            </section>

            <section className="about-section">
              <h3>致谢</h3>
              <ul className="about-thanks">
                {manifest.acknowledgements.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>

            <section className="about-section">
              <h3>隐私与免责</h3>
              <p>
                不申请网络权限、不收集任何数据、无账号体系；工程与素材只保存在本机。
                清单里的存储相关权限只有两条：`WRITE_EXTERNAL_STORAGE`（`maxSdkVersion=28`，仅 Android 8–9
                写公共下载目录时才会用到）与 `MANAGE_EXTERNAL_STORAGE`（**不会自动申请**，只在导出面板点
                「授予存储权限」时跳系统设置；不授予也能导出到应用专属目录或走系统保存对话框）。
              </p>
              <p>本软件为第三方开源工具，与小米公司无关联，非官方产品；使用风险自负。</p>
            </section>

            <p className="about-manifest-hint">第三方清单读取自 {ABOUT_MANIFEST_FILE}（随 APK 离线提供）。</p>
          </div>
        ) : null}

        {view === "licenses" ? (
          <div className="about-body">
            <p className="about-section about-license-intro">
              以下全文随 APK 打包（`assets/app/licenses/`），断网也能读到文件末尾。
            </p>
            <ul className="about-license-list">
              {manifest.licenseFiles.map((entry) => (
                <li key={entry.id}>
                  <button type="button" className="about-license-item" onClick={() => openLicense(entry)}>
                    <span className="about-license-item-title">{entry.title}</span>
                    <span className="about-license-item-meta">
                      {entry.license}
                      {entry.note ? ` · ${entry.note}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {view === "license" ? (
          <div className="about-body about-license-body">
            <p className="about-section about-license-intro">
              本程序不提供任何担保（GPL-3.0 §15/§16）；下文是许可证全文。
            </p>
            <div className="about-license-toolbar">
              <button
                type="button"
                className="about-link-btn"
                onClick={() => {
                  void copyText(licenseText).then((ok) => {
                    setCopied(ok);
                    window.setTimeout(() => setCopied(false), 1600);
                  });
                }}
              >
                <span>{copied ? "已复制" : "复制全文"}</span>
              </button>
            </div>
            {licenseLoading ? <p className="about-license-loading">正在读取许可证全文…</p> : null}
            <pre className="about-license-text">{licenseText}</pre>
          </div>
        ) : null}

        {view === "main" ? (
          <div className="about-actions">
            <button type="button" className="about-donate-btn" onClick={onOpenDonation}>
              <Gift size={16} />
              <span>捐赠</span>
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
