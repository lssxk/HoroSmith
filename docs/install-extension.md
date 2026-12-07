# 安装到手表：接口预留（本阶段不实现）

| 项 | 内容 |
| --- | --- |
| 状态 | **只留接口**（V0.7 落地，见 [`roadmap.md`](roadmap.md)）；本阶段**不实现任何传输** |
| 依据 | [`architecture.md`](architecture.md) ADR-08 |
| 硬约束 | **不新增权限**、不联网、不绕过签名/加密/DRM、不写固件 |
| 为什么先留 | 安装链路已确定要做，但仍有 C 级阻塞（握手 payload、分包、鉴权）；先定接口位置，避免将来把 UI 与业务写死 |

---

## 1. 能力边界

**V0.7 只交付**：
1. TS 侧 `WatchInstaller` 接口与类型（调用返回 `NOT_IMPLEMENTED`）。
2. 宿主侧 `InstallBridge` 桩（方法签名 + 错误码）。
3. UI 上一个**禁用态**入口（点了提示「未实现」）。
4. 本文档（含未来权限与协议清单）。

**不交付**：任何蓝牙/USB 代码、任何权限申请、任何设备握手。

**与「推送到模拟器」的关系（口径，2026-12-06）**：App 内确实有「部署到模拟器 / 推送到模拟器…」入口（`App.tsx`、`BuildBinDialog.tsx`、`DeviceDeployDialog.tsx`），但那是**桌面 Tauri 构建**的能力：**ADB 仅在桌面 Tauri 构建启用，Android APK 内不可用**（`isTauriApp` 恒为 false），传输协议代码不在 APK 运行路径。Android 端仍等价于「入口可见、功能未实现」，与本文件的能力边界不冲突。

---

## 2. JS 侧接口（语义契约）

```
installer.capabilities()            → { transports: [], available: false }
installer.install({ deviceId, binBytes, transport?, onProgress? })
                                    → Promise<InstallResult>（当前立即 reject NOT_IMPLEMENTED）
installer.cancel()                  → void
installer.on("progress" | "state" | "error", handler)
```

**事件语义**（现在只定语义，不定参数细节）：
- `state`: `idle → checking → preparing → transferring → verifying → done | error | cancelled`
- `progress`: 只承诺「单调递增的 0–1 与可选字节数」，**不承诺分片大小**（协议未验证）
- `error`: `code` + 中文 `message` + `recoverable` 布尔

**为什么接口先定**：导出页的「导出 → 安装」两步流程是产品需求；先把按钮位置与状态机定下，将来只补实现，不动 UI。

---

## 3. 原生 channel 契约（与 [`android-host.md`](android-host.md) §4 同一套桥）

| 方法 | 参数 | 返回 |
| --- | --- | --- |
| `install.capabilities` | `{}` | `{ transports: [], available: false }` |
| `install.start` | `{deviceId, bytes, transport, options}` | `{sessionId}` 或 `E_NOT_IMPLEMENTED` |
| `install.progress` | `{sessionId}` | `{state, ratio, bytesSent}`（轮询式，注释见下） |
| `install.cancel` | `{sessionId}` | `{}` |
| `install.verify` | `{sessionId}` | `{ok, detail}` |

> 进度既可用「原生主动 post 事件」也可用「页面轮询」；V0.7 定用**页面轮询**（壳侧不主动推送，降低复杂度），实现时若需要再改。

**错误码**：`E_NOT_IMPLEMENTED`（本阶段唯一会返回的）· 未来：`E_DEVICE_NOT_FOUND` / `E_PAIRING_REQUIRED` / `E_AUTH_FAILED` / `E_TRANSFER_FAILED` / `E_VERIFY_FAILED` / `E_CANCELLED`。

---

## 4. 传输通道预留表（现在不写代码）

| 机型族 | 通道 | 状态 | 依据 |
| --- | --- | --- | --- |
| O62 / 手表 S4 类 | BR/EDR SPP（先配对，L1 帧 + 握手） | ⏸ 未验证 | `待开发/` 材料；握手 payload 仍缺 |
| n67 / 手环 9 Pro 类 | BLE（GATT + 鉴权） | ⏸ 未验证 | 同上 |
| 其它 | 未知 | ⏸ | 无资料 |

**决策顺序**：先拿到真机 + 抓包 → 补 `待开发/docs/` → 再实现。**在拿到验证数据前，不写任何进 APK 运行路径的传输代码**（桌面 Tauri 的 ADB 调试通道不算交付物，Android 端不打包其运行路径）。

---

## 5. 权限预留（现在**不申请**，只登记）

> 下面这些是「将来实现安装时必须加」的权限清单。**本阶段 APK 一条都不加**，V0.7 验收要求权限 diff 为空。

| 权限 | 何时需要 | 最小化策略 |
| --- | --- | --- |
| `BLUETOOTH_CONNECT`（API 31+） | BLE/SPP 连接 | 只在实际安装流程时请求运行时权限 |
| `BLUETOOTH_SCAN`（API 31+） | 发现设备 | 优先让用户手动选已配对设备，避免扫描权限 |
| `ACCESS_FINE_LOCATION`（API ≤ 30） | 旧系统 BLE 扫描 | 若只做已配对连接，可不申请 |
| `BLUETOOTH` / `BLUETOOTH_ADMIN`（API ≤ 30） | 旧系统蓝牙 | 需 `maxSdkVersion=30` |

**绝对不申请**：`INTERNET`（离线承诺，ADR-07）、`WRITE_SETTINGS`、任何后台/前台服务常驻（除非安装过程需要短时前台服务，届时单独评审）。

---

## 6. 安全与产品约束

1. **每次安装必须用户显式确认**（选择设备 + 看到目标表盘名），不允许静默安装。
2. **不绕过签名 / 加密 / DRM**：协议允许就传，不允许就报「设备拒绝」，不做逆向绕过。
3. **不写固件**、不改系统分区、不要求 Root。
4. **失败可恢复**：传输中断后设备状态由设备侧决定；我们只保证不重复发脏数据，并提示用户重试或改用外部工具。
5. **失败不甩锅**：错误信息必须给「下一步怎么做」（重试 / 重新配对 / 用 AstroBox 等外部工具）。

---

## 7. V0.7 验收清单

- [ ] `installer.install()` 返回 `E_NOT_IMPLEMENTED`（不是崩溃、不是超时）。
- [ ] 导出页入口存在且为禁用态，点按提示明确。
- [ ] `uses-permission` 与 V0.6 完全一致（0 新增）。
- [ ] 仓库内无 `BLUETOOTH_` / `USB_` / `NFC` 的生产代码引用（文档与注释除外）。
- [ ] 接口类型与本文档逐字段一致（review 签字）。

---

## 8. 与旧材料的关系

旧的安装材料在 `待开发/`（`captures/`、`devices/`、`docs/`、`probe/`），**不入库、不随 APK 分发**。恢复实施时：
1. 先读 `待开发/README.md` 的现状；
2. 真机抓包补 C 级字段；
3. 再按本文档实现 `install.*`，**权限随实现一起加，并同步更新本文档与关于页**。
