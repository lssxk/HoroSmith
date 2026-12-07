# Android 宿主（极薄 WebView 壳）

| 项 | 内容 |
| --- | --- |
| 状态 | 规格定稿（2026-12-04）；实现见 [`roadmap.md`](roadmap.md) **V0.1** |
| 决策依据 | [`architecture.md`](architecture.md) ADR-04（不用 Tauri mobile / Capacitor） |
| 一句话 | 壳只做三件事：**装载本地资产**、**SAF 文件桥**、**（未来）安装桥**。产品逻辑一行都不在壳里 |

---

## 1. 边界（硬约束）

1. **壳里没有产品逻辑**：不解析 `resource.bin`、不拼表盘、不做业务判断。
2. **壳代码总量目标 ≤ 600 行**（Kotlin）。超过说明逻辑该搬回 TS —— 这是 ADR-04 的反悔信号。
   **实现现状（2.1.0）**：实际 **1197 行**（`MainActivity.kt` 431 / `Bridge.kt` 425 / `SafFs.kt` 331 / `InstallBridge.kt` 10）。超出部分来自 SAF/DocumentsContract 写入兼容链与双通道桥的健壮性代码（64 KB 分片、整轮重试、片序与字节数核对、`wt→rwt→w` 写模式回退、MediaStore/公共目录/应用专属目录三级回退），**仍无表盘业务**；判定口径是「有没有产品逻辑」，不是纯行数。
3. **权限只有两条存储权限、且都不自动申请**：`WRITE_EXTERNAL_STORAGE`（`maxSdkVersion=28`，仅 Android 8–9 写公共下载目录）与 `MANAGE_EXTERNAL_STORAGE`（**声明但不自动申请**，只在用户点「授予存储权限」时跳系统设置）。**无 `INTERNET` / 蓝牙 / NFC / USB，无其他运行时权限**；`uses-permission` 清单逐版 diff 必须为空（门禁 G7）。
4. **桥优先走 `WebMessagePort`，并保留 `addJavascriptInterface` 兜底**（**2026-12-09 修订**）：
   原约束是「一律走 WebMessagePort」。但 dev.10 的真机反馈证明 `postWebMessage` 的端口在部分机型/定制内核上
   根本到不了页面（表现就是「原生桥未连接」，导入导出全哑），只留一条通道等于把功能押在某款 ROM 的实现上。
   现在两条通道并存：页面控制消息优先端口，端口不可用时走 `window.VelaNative.call(json)`，
   回包同时投两条、页面按 `id` 去重。注入面风险由「只加载本地资产 + 无 INTERNET 权限」兜住。
5. **不加载网络资源**：`setAllowFileAccess(false)`、`setAllowContentAccess(false)`、混合内容禁止；页面只来自 `WebViewAssetLoader`。

---

## 2. 目录结构

```
android-host/
├── build.gradle.kts             minSdk 26 · targetSdk 35 · compileSdk 35
│                                （另有 preBuild 挂的 syncWebAssets / ensureWebAssets 资产同步任务）
│                                （settings.gradle.kts 在仓库根：include(":android-host")）
└── src/main/
    ├── AndroidManifest.xml      无 INTERNET、无存储、无蓝牙；launchMode=singleTask
    ├── assets/app/              ← 构建时由 Gradle 从 app-web/dist 自动同步（vite 产物，不入库）
    └── kotlin/com/horosmith/host/
        ├── MainActivity.kt      创建 WebView + WebViewAssetLoader + 安全开关 + 页面装载、生命周期、返回键
        │                        （不存在独立的 WebViewHost.kt，实现期已并入本文件）
        ├── Bridge.kt            桥协议分发（method → handler），双通道回包
        ├── SafFs.kt             SAF 读写（DocumentFile + persistable URI）
        └── InstallBridge.kt     安装桥桩（V0.7 只留签名，返回 NOT_IMPLEMENTED）
```

构建顺序：`app-web` 先 `npm run build` → **Gradle 的 `syncWebAssets` 在 `preBuild` 自动把 `dist/` 同步到 `android-host/src/main/assets/app/`** → `./gradlew :android-host:assembleDebug`（仓库自带 Gradle wrapper 8.11.1）。不需要手工 `cp`/`rsync`，漏了也不会再打出白屏空壳。

---

## 3. 页面装载

| 项 | 取值 |
| --- | --- |
| 资产来源 | `assets/app/index.html`（vite 产物，`base` 必须设为相对路径） |
| 装载方式 | `androidx.webkit.WebViewAssetLoader`，域 `appassets.androidplatform.net` |
| 起始 URL | `https://appassets.androidplatform.net/assets/app/index.html` |
| 文件访问 | `allowFileAccess=false`、`allowContentAccess=true`（**2026-12-05 修正**：系统选择器回传 `content://`，关掉会导致 `<input type=file>` 选完拿不到字节）、`allowFileAccessFromFileURLs=false` |
| 混合内容 | `MIXED_CONTENT_NEVER_ALLOW` |
| 存储 | 启用 DOM Storage（IndexedDB 需要）；**不用 Cookie** |
| 缩放/滚动 | 关闭 WebView 自带缩放，字号与布局全由页面负责（`WebSettings.textZoom` 保持默认） |
| 返回键 | 先给页面处理机会（`WebView.canGoBack` / 页面自定义返回），否则退出 |

**为什么不用 `file://`**：`file://` 下 IndexedDB 与 `fetch` 行为不一致，且资产隔离差；AssetLoader 提供稳定 origin。

---

## 4. JS ↔ 原生桥协议

### 4.1 传输

**dev.11 起有两条通道**（同一份 JSON 协议，`id` 由页面生成）：

| 通道 | 页面 → 原生 | 原生 → 页面 |
| --- | --- | --- |
| 主：WebMessagePort | `port.postMessage(json)` | `WebMessagePort.postMessage(json)` |
| 兜底：JS 接口 | `window.VelaNative.call(json)`（`addJavascriptInterface`） | `evaluateJavascript("window.__horosmithBridgeReceive(<quoted json>)")` |

- 页面启动时两条都探一次，端口到了就用端口；端口没到但 `window.VelaNative` 在，就用 JS 接口。
  `isHostBridgeReady()` = 任一条可用；编译面板会显示当前走的是哪条。
- 回包两条都发（`Bridge.send`），页面按 `id` 去重 —— 不会因为两条都通就处理两次。
- `Bridge` 实例在 `onCreate` 建一次，`onPageFinished` 只 `rebindPort`（换新端口）：
  页面重载不会让正在跑的分片传输会话作废。
- 两条都不通时还有最后一层：页面用 `data:` 链接下载，宿主 `DownloadListener` 解码后写进
  `下载/<folder>/`（成功/失败都 Toast）。这条只为「至少能存下来」，文件名取 `contentDisposition`
  或 `resource.bin`。
- 消息体（单行 JSON，字段固定）：

```json
{ "id": "req-7", "method": "fs.readBytes", "params": { "uri": "content://...", "offset": 0, "length": 4096 } }
```

响应：

```json
{ "id": "req-7", "ok": true, "result": { "bytes": "<base64>" } }
{ "id": "req-7", "ok": false, "error": { "code": "E_NO_PERMISSION", "message": "用户未授权目录" } }
```

- **二进制一律 base64**（`WebMessage` 只传字符串最稳；**单条消息不要超过约 256 KB**）。大文件走分片：
  `fs.transferBegin` → `fs.transferChunk`（**dev.10 起 64 KB/片**，`index` 递增且必须严格连续）→ `fs.transferFinish`，失败用 `fs.transferAbort` 收尾。
  dev.8 及更早把整个 `resource.bin` 塞进一条消息，几 MB 的表盘必然发不出去，JS 只等到 `E_TIMEOUT`。
- **每个请求必须回**：超时 30 s 由壳侧兜底回 `E_TIMEOUT`；页面侧另有 15 s 软超时。
- 并发：壳侧串行执行（避免 SAF 并发写坏），页面侧可排队。

### 4.2 方法表（V0.1 / V0.5 需要）

| 方法 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `fs.pickDirectory` | `{mode:"read"\|"write"}` | `{uri, name}` | `ACTION_OPEN_DOCUMENT_TREE` + `takePersistableUriPermission` |
| `fs.pickFile` | `{mime}` | `{uri, name, size}` | `ACTION_OPEN_DOCUMENT`（单文件兜底路径） |
| `fs.list` | `{uri}` | `[{name, uri, isDir, size}]` | `DocumentFile.listFiles()` |
| `fs.readBytes` | `{uri, offset?, length?}` | `{bytes}` | 分片读（上限 8 MB） |
| `fs.writeBytes` | `{uri, bytes, mode:"create"\|"truncate"}` | `{uri}` | 写文件；先写临时再替换，避免半截文件 |
| `fs.mkdir` | `{parent, name}` | `{uri}` | |
| `fs.delete` | `{uri}` | `{}` | 只允许删用户授权树内的文件 |
| `fs.exists` | `{uri}` | `{exists, size, isDir}` | |
| `fs.saveDocument` | `{suggestedName, mime, bytes}` | `{uri}` | 旧接口（dev.9 起页面改用分片，保留兼容）：`ACTION_CREATE_DOCUMENT` 导出单文件 |
| `fs.exportToDownloads` | `{name, mime, folder, bytes}` | `{path, folder, name}` | 旧接口（dev.8）：直接写 `下载/<folder>/`；dev.9 页面改用分片 |
| `fs.transferBegin` | `{mode:"downloads"\|"document", name, mime, folder}` | `{token}` | **dev.9**：开始分片传输；`downloads` 直接落到下载目录，`document` 先弹系统另存为框 |
| `fs.transferChunk` | `{token, index, bytes}` | `{index, size, total}` | **dev.9**：追加一片（`index=0` 截断重写）；**dev.10**：片序必须严格连续，宿主回报累计字节数 |
| `fs.transferFinish` | `{token}` | `{kind:"downloads"\|"app"\|"document", path, note}` | **dev.9**：合并分片并落盘；`kind=app` 表示退到了应用专属目录，`note` 是给用户看的原因 |
| `fs.transferAbort` | `{token}` | `{}` | **dev.9**：放弃传输并清理缓存分片 |
| `fs.storageStatus` | `{}` | `{api, granted, mediaStore, folder, publicDir, appDir}` | **dev.9**：当前是否具备直接写公共下载目录的权限；**dev.10** 增加 MediaStore 能力与真实目录，供导出面板提示 |
| `fs.requestStorage` | `{}` | `{started, granted, api}` | **dev.9**：Android 11+ 打开「所有文件访问」设置页，8–9 弹运行时存储授权 |
| `fs.mkdir` | `{parent, name, type:"dir"\|"file"}` | `{uri}` | **实现补充**：在 SAF 树内建目录/文件 |
| `fs.pickFiles` | `{mime, multiple}` | `[{name, mime, size, bytes}]` | **实现补充**：`ACTION_OPEN_DOCUMENT` 多选并直接读回 base64 字节（手机素材导入） |
| `ui.toast` | `{text}` | `{}` | 轻提示 |
| `ui.openExternal` | `{url}` | `{opened:true}` | **实现补充**：关于页「在浏览器打开」，只接受 http(s)，交给系统浏览器（壳无 INTERNET，不把外链装进 WebView） |
| `app.info` | `{}` | `{versionName, versionCode, sdk, model}` | 诊断用 |
| `log.write` | `{level, tag, message}` | `{}` | 落本地环形日志（无网络上报） |
| `install.*` | — | — | **V0.7 起才有**，见 [`install-extension.md`](install-extension.md) |

### 4.3 错误码

`E_NO_PERMISSION` · `E_NOT_FOUND` · `E_IO` · `E_TIMEOUT` · `E_BAD_REQUEST` · `E_TOO_LARGE` · `E_CANCELLED` · `E_NOT_IMPLEMENTED`

页面必须按错误码给出中文提示，**不允许静默失败**。

---

## 5. SAF 细节（最容易踩的坑）

1. `ACTION_OPEN_DOCUMENT_TREE` 之后必须 `takePersistableUriPermission(uri, READ|WRITE)`，否则重启后失效。
2. 只能操作**用户显式选择的树内** URI；不得拼接裸路径（Android 10+ 分区存储）。
3. 目录树读写在部分 ROM 上不稳定（风险 B5）：V0.6 必须做兼容矩阵；兜底走单文件 `ACTION_OPEN_DOCUMENT` / `ACTION_CREATE_DOCUMENT`。
4. 写文件用「临时文件 + 改名替换」：`fs.writeBytes` 先写 `*.tmp` 再替换目标，避免导出中断留下坏包。
5. **写入模式要兼容**（dev.10）：`openOutputStream` 只试 `"wt"` 时，部分厂商 DocumentsProvider 会直接抛异常，表现为「选完保存位置却没文件」；统一按 `wt → rwt → w` 回退，写完后核对字节数。
6. **应用专属目录不是「导出成功」**（dev.10）：`/sdcard/Android/data/<包名>/…` 在 Android 11+ 对文件管理器不可见；`kind=app` 时页面必须自动改走 `ACTION_CREATE_DOCUMENT`。
7. **`postWebMessage` 不保证送达**（dev.11）：真机上「原生桥未连接」就是端口没到页面。必须保留 `addJavascriptInterface` 通道，且回包投两条（页面按 `id` 去重）。
8. **MediaStore 的 `"wt"` 也可能被拒**（dev.11）：`resolver.openOutputStream(uri, "wt")` 在部分 ROM 的 pending 行上会抛异常；统一走 `SafFs.openForWrite` 的 `wt → rwt → w → 默认` 兼容链。
9. **`evaluateJavascript` 只认主线程**（dev.11）：JS 接口的回包必须 `webView.post { ... }` 后再调，否则偶发静默失败；JSON 用 `JSONObject.quote()` 包成 JS 字符串字面量。
7. 存储权限：Android 10+ 的 `WRITE_EXTERNAL_STORAGE` 完全失效，能写公共下载目录的只有
   MediaStore（免权限，部分 ROM 会拒）或「所有文件访问权限」（`MANAGE_EXTERNAL_STORAGE`，需用户在设置里打开）。
   dev.9 起清单声明了后者，但**不自动申请**：只在导出面板点「授予存储权限」时跳系统页；写不进去就退到应用专属目录
   （`/sdcard/Android/data/<包名>/files/制作表盘导出/`）并如实返回路径。8–9 仍在运行时申请 `WRITE_EXTERNAL_STORAGE`（`maxSdkVersion=28`）。

---

## 6. 生命周期与内存

| 项 | 处理 |
| --- | --- |
| 后台回收 | `onSaveInstanceState` 记录当前工程 URI；壳被杀后重开提示「恢复上次工程」 |
| WebView 进程 | 不单独开进程（内存换简单）；V0.6 若 OOM 再评估 `android:process` |
| 大图 | 解码结果用 `ImageBitmap`，页面侧 LRU 上限按「≤ 总像素 64M」预算；壳不管内存策略 |
| 旋转 | 锁定竖屏（编辑器以竖屏为主）；平板横屏 V0.6 再评估 |

---

## 7. 构建与产物

```bash
# 1) 前端（JDK 17 + Node ≥ 20.19）
cd app-web && npm ci && npm run build          # 产物 dist/
# 2) 打包 —— 资产同步由 Gradle 的 syncWebAssets（preBuild）自动完成，不用手工 cp/rsync
gradle :android-host:assembleDebug --offline    # 产物复制到 apk构建/<版本>/
```

- 版本号只改 `android-host/build.gradle.kts` 的 `versionCode` / `versionName`。
- 构建日志必须记录：APK 大小、sha256、权限清单、SDK、测试统计。

---

## 8. 验收（V0.1 门禁）

- [ ] 冷启动 ≤ 2 s（真机录制基线）。
- [ ] 断网（飞行模式）全程可用。
- [ ] `uses-permission` 只有 `WRITE_EXTERNAL_STORAGE`(maxSdkVersion=28) + `MANAGE_EXTERNAL_STORAGE`（无 INTERNET / 蓝牙 / NFC / USB）。
- [ ] 页面 `fetch` 只命中 `appassets.androidplatform.net`（日志断言）。
- [ ] 返回键行为正确（页面有历史先回页面）。
- [ ] 壳代码行数达标或已说明（当前 1197 行，见 §1 第 2 条；`wc -l` 统计）。
