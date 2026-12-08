# app-web — HoroSmith 产品（TS/React）

从上游 [`vendor/VelaWatchFaceEditor/src/`](../vendor/VelaWatchFaceEditor/src/) fork（GPL-3.0-or-later）。
**这里是唯一的产品逻辑**：编辑器 UI、manifest 模型、`resource.bin` 编译、虚拟文件系统、宿主桥客户端。

> 许可证：本目录的 `LICENSE` 是**上游原样副本**（逐字节，不含本项目追加的头），整体许可证以
> 仓库根 [`LICENSE`](../LICENSE)（逐字 GPL-3.0 全文，含 "How to Apply These Terms" 附录）为准。
> 本项目自己的版权行在根 `LICENSE` 抬头与各文件头注释里。

## 跑起来

```bash
npm ci
npm run dev        # 浏览器调试（无宿主：导出走 Blob 下载）
npm test           # 311 条用例 / 51 个文件（含自造示例工程的造盘闭环）
npm run typecheck
npm run build      # dist/ → 复制进 android-host/src/main/assets/app/
```

> 构建资产约定：`app/core/about-manifest.json` 是**关于页清单的唯一数据源**，
> `vite.config.ts` 在构建时把它原样输出成 `dist/third-party.json`（随 APK 打进 `assets/app/`）；
> 不要再往 `public/` 放第二份副本（两份会漂移）。

## 目录

| 路径 | 作用 |
| --- | --- |
| `app/core/compiler/` | 上游编译链（full build），**与 `vendor/` 快照逐字节相同**（dev.12 回归上游原样，见 HANDOFF §5 dev.12）；本项目自研只在 `verify.ts`（产物自检）与 `previewFallback.ts`（预览兜底） |
| `app/core/fs/virtualFs.ts` | 新增：内存 + IndexedDB 虚拟 FS（替代 WebView 缺失的 File System Access API） |
| `app/core/fs/hostBridge.ts` | 新增：双通道宿主桥客户端（WebMessagePort + `VelaNative`，SAF 导入/导出、toast、外链） |
| `app/core/about-manifest.json` | 关于页清单（**唯一数据源**）：应用信息、许可证清单、第三方组件、致谢 |
| `app/core/about.ts` | 关于页数据访问：import 同一份 JSON 做兜底 + 运行时读资产 |
| `app/core/vfcRoundtrip.test.ts` | 新增：造盘结构 / 预览块规则 / 单点 diff / RLE 单测 |
| `app/components/mobile/StartScreen.tsx` | 新增：移动端首页（新建 / 打开 / 恢复 / 示例 + 四步流程） |
| `app/components/dialogs/HelpDialog.tsx` | 新增（dev.13）：新手帮助 |
| `app/core/viewport.ts` | 新增（dev.13）：软键盘让位（`--keyboard-inset`） |
| `public/demo/` | 内置示例工程（素材由 `scripts/make-demo-assets.py` 生成，无第三方素材） |
| `public/licenses/` | 随 APK 打包的许可证全文 3 份：GPL-3.0、Noto Sans OFL-1.1、Apache-2.0 |
| `MODIFICATIONS.md` | 逐文件改动记录（HANDOFF 红线 1） |

## 造盘闭环（2.0.0-dev.2）

> 当前版本 **2.1.1**（versionCode 213，含「导入 JPG 后读不出尺寸」修复）：真机反馈 15 项（导出体积/写坏表、组合图片入口、自定义字体、视频动图、免责声明、返回二次确认、辅助线遮挡、缩放 ±5% 等）（素材缩放 0×0/放大还原、素材页单击改属性·长按删除、
> 添加时间属性菜单、壁纸按可视区域裁切、下拉菜单出屏、元素长按排序、TTF/抠图浮层层级、导出文件名、开始页居中）
> 并新增日期与指针组件，详见 `docs/HANDOFF.md` 的 2.1.1 章节。
>
> 2.0.0-dev.25：数字图集帧序映射（`core/digitAtlas.ts` + `components/DigitAtlasMapping.tsx`）、
> TTF/OTF → 数字图集（`core/fontAtlas.ts` + `components/dialogs/FontAtlasDialog.tsx`）、
> 宿主桥双通道（`core/fs/hostBridge.ts`）、**新手帮助与手机深度适配**（`components/dialogs/HelpDialog.tsx` +
> `core/viewport.ts`；底栏/顶栏/首页重排，空画布与素材页改为"图片优先"）。
> dev.14：数据源写法归一化（`core/dataSourceValue.ts`）、数字时间二级选择、亮色化收口；
> 关于页改读 `third-party.json`（源在 `app/core/about-manifest.json`），许可证全文子页随 APK 打包。
> dev.25（2026-12-06）：修底部「导出」按钮文字与底色同色（真机看不见）＋ 点「导出」先二次确认
> ＋「更多」里去掉模拟器推送入口；版本 2.0.0-dev.25 / versionCode 25。
> 2.1.0（2026-12-06）：动效与 UI 打磨 + release 显式开启 v1/v2/v3 签名；版本 2.1.0 / versionCode 210。
>
> **合规修复（dev.14，2026-12-06）**：移除 npm 包 `misans` 与全部 MiSans `@font-face`/预览字体引用
> —— 其字体协议禁止再分发字体本体、不可转让且可撤销，与 GPL-3.0 §7 冲突；现在随包字体只有
> Noto Sans（OFL-1.1，无 Reserved Font Name）。表盘格式里的 `fontId`（0–3 = MiSans 系列）是**设备字体
> 编号**，由手表侧渲染，不受影响。同时移除未再使用的 `@codemirror/theme-one-dark`。

空白 O62（464×464）→ 添加 8 类组件 → 2 普通样式 + AOD → 保存（自动生成 464×464 预览）
→ 编译 `resource.bin` → `vfc verify` 全绿 → `vfc rebuild` 逐字节一致。

## 已知缺口

- 打开已有 `.bin`（解码/patch）未实现（V0.4/V0.5）。
- 素材缩放（非 100%）、图集/字体编辑页、8 向缩放手柄未做（V0.3/V0.6）。
- **暗色主题不做**：App 只提供亮色主题（`styles.css` 的 `:root` 写死 `color-scheme: light`），口径见 `docs/ui-design.md` §1.1/§1.2。
- 真机未验证（WebView 桥与 SAF 仅按规格实现，本会话未安装到手表）。
- 去掉 MiSans 后，中文表盘文字的**预览**字体走系统字体回退（装置上仍由手表自己的字体渲染，不影响出包）。
