# android-host —— 极薄 WebView 壳（Kotlin）

> 状态：**已实现（2.1.0，versionCode 210）**。Kotlin 合计 **1197 行**。dev.10 补：分片顺序校验 / 64 KB 分片 / SAF 写模式兼容链 / 写入字节数核对 / 应用专属目录回退由页面转系统保存对话框 / 每次页面加载重投 MessagePort。
> dev.11 补：**双通道桥**（`WebMessagePort` + `addJavascriptInterface("VelaNative")`，回包双投、页面按 id 去重）；`Bridge` 只建一次、页面重载只换端口（进行中的分片传输不作废）；`DownloadListener` 兜底解析 `data:` 下载写进下载目录；MediaStore 写入复用 `wt → rwt → w` 兼容链。规格见 [`../docs/android-host.md`](../docs/android-host.md)。

只做三件事：**装载本地资产**、**SAF 文件桥**、**（未来）安装桥**。没有产品逻辑。

```
android-host/
├── build.gradle.kts               minSdk 26 · targetSdk 35 · compileSdk 35
└── src/main/
    ├── AndroidManifest.xml        2 条存储权限（见下），无 INTERNET / 蓝牙 / NFC / USB
    ├── assets/app/                ← app-web/dist 复制进来（本地产物，不入库）
    ├── res/values/styles.xml
    └── kotlin/com/horosmith/host/
        ├── MainActivity.kt        WebView + AssetLoader + 原生选择器（431 行）
        ├── Bridge.kt              WebMessagePort / JS 接口双通道分发 + base64 二进制（425 行）
        ├── SafFs.kt               SAF/DocumentsContract 读写（331 行）
        └── InstallBridge.kt       安装桥桩（10 行，返回 NOT_IMPLEMENTED）
```

合计 1197 行（431 + 425 + 331 + 10）。

## 权限（`AndroidManifest.xml` 实际声明）

| 权限 | 条件 | 用途 |
| --- | --- | --- |
| `WRITE_EXTERNAL_STORAGE` | `android:maxSdkVersion="28"` | **仅 Android 8–9** 写公共「下载/制作表盘导出/」目录；高版本不会申请也不显示 |
| `MANAGE_EXTERNAL_STORAGE` | 声明但不自动申请 | **只在用户点导出面板的「授予存储权限」时**跳系统设置页；不授权照样能导出（退到应用专属目录 / 系统保存对话框） |

没有 `INTERNET` / 蓝牙 / NFC / USB。Android 10+ 的常规导出走 MediaStore（无需权限），文件读写主路径走 SAF。

## 桥协议（与 `docs/android-host.md` §4 的差异）

在规格方法表之上，落地时补了两个方法（页面侧 `app/core/fs/hostBridge.ts` 使用）：

| 方法 | 参数 | 返回 | 用途 |
| --- | --- | --- | --- |
| `fs.saveDocument` | `{suggestedName, mime, bytes}` | `{uri}` | `ACTION_CREATE_DOCUMENT` 导出单文件（`resource.bin`） |
| `fs.mkdir` | `{parent, name, type:"dir"\|"file"}` | `{uri}` | 在 SAF 树内建目录/文件（写回工程时用） |
| `fs.pickFiles` | `{mime, multiple}` | `[{name,mime,size,bytes}]` | `ACTION_OPEN_DOCUMENT` 多选并读回字节（素材导入） |
| `ui.openExternal` | `{url}` | `{opened:true}` | 关于页「在浏览器打开」：只接受 http(s)，交给系统浏览器（壳自身不联网） |

其余方法（`fs.pickDirectory` / `fs.list` / `fs.readBytes` / `fs.writeBytes` / `fs.exists` /
`fs.delete` / `ui.toast` / `app.info` / `log.write`）与规格一致。

## 构建

```bash
# 1) 前端产物（dist/）—— 复制进 assets/ 由 Gradle 的 syncWebAssets 任务自动完成，不用手工 cp
cd ../app-web && npm ci && npm run build

# 2) 壳（JDK 17 + Android SDK 35；Gradle 8.11.1，离线）
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-arm64 ANDROID_HOME=/usr/lib/android-sdk
../gradlew --offline --no-build-cache :android-host:assembleDebug    # 仓库自带 wrapper（8.11.1）
```

产物：`android-host/build/outputs/apk/debug/android-host-debug.apk`，复制到 `../apk构建/<版本>/`，并附 `build-<日期>.log` + `sha256.txt`。

> **资产同步（2026-12）**：`preBuild` 会先跑 `syncWebAssets`（`app-web/dist` → `src/main/assets/app`，`Sync` 会清掉上次残留），
> 再跑 `ensureWebAssets` 校验 `assets/app/index.html` 存在。dist 不在但有已复制好的资产时跳过同步（离线/临时目录构建可用）；
> 两者都没有则构建失败并提示先 `npm ci && npm run build` —— 不再出现「能装但白屏」的空壳。

### 正式签名（release）

密钥不进仓库；`android-host/build.gradle.kts` 只从 `local.properties`（`.gitignore` 已忽略）或同名环境变量读取：

| 键 | 含义 |
| --- | --- |
| `VELA_KEYSTORE` | keystore 绝对路径（建议先复制到 ASCII 路径，如 `/tmp/vela-release.jks`） |
| `VELA_KEYSTORE_PASSWORD` | keystore 口令 |
| `VELA_KEY_ALIAS` | 别名（当前正式密钥为 `vela-release`） |
| `VELA_KEY_PASSWORD` | 私钥口令 |

```bash
./gradlew :android-host:assembleRelease    # 仓库自带 wrapper；无执行位时用 `sh gradlew ...`；也可用本机 gradle 8.11.1
# 产物 android-host/build/outputs/apk/release/android-host-release.apk
# 校验：java -jar $ANDROID_HOME/build-tools/35.0.0/lib/apksigner.jar verify --print-certs <apk>
```

没有配置密钥时 release 仍可构建（未签名），CI 不会因此失败。

**两个环境坑（dev.13/dev.14 实测）**：

- `/sdcard` 上 `npm` / `tsc` 会 EACCES（不支持软链接）：先把 `app-web` 同步到 `/tmp/vela-app` 构建，再把 `dist/` 复制回资产。
- 仓库路径含中文：Gradle 会报 `Malformed input or input contains unmappable characters` / `InvalidPathException`，需在 ASCII 路径（如 `/tmp/vela-apk`）下构建，产物再复制回 `apk构建/`。

## 纪律

1. 壳里**不许**解析 `resource.bin`、不许做表盘业务
2. **桥双通道**（dev.11 起）：主通道 `WebMessagePort`；另注册 `addJavascriptInterface("VelaNative")` 作**兜底通道**（部分 ROM 上 `WebMessagePort` 首帧投递失败会让页面报「原生桥未连接」）。两条通道回包双投，页面按请求 id 去重
3. **权限只有上面两条存储权限**，且都不自动申请：`WRITE_EXTERNAL_STORAGE` 用 `maxSdkVersion=28` 限定在 Android 8–9，`MANAGE_EXTERNAL_STORAGE` 只在用户点「授予存储权限」时跳系统设置；不申请 `INTERNET` / 蓝牙 / NFC / USB，也没有其他运行时权限
4. 不用 `file://` 装载页面（用 `WebViewAssetLoader`）
5. `allowContentAccess` 必须为 `true`：系统选择器回传 `content://`，关掉会导致 `<input type=file>` 拿不到字节
