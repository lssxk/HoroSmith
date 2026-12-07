# probe/ —— 逆向证据与历史工具

**这个目录不参与产品构建，也不进入 `vfc` 包。** 它是"结论是怎么来的"这件事的存档。

## 内容

| 路径 | 说明 |
| --- | --- |
| `resource-bin-逆向记录.md` | ★ 格式逆向记录（`resource.bin` 结构 / 图像块 / RLEv20 / 调色板 + 验证证据；已脱敏） |
| `miwf_rle.py`、`miwf_parse.py`、`miwf_selftest.py` | 第一版研究脚本（产品版已重构进 `vfc/`） |
| 本机反编译产物（已 gitignore） | **仅作参考，禁止进入产品仓库或再分发** |
| `watchface/`、`watchface2/`、`watchface3/` | 3 个 O62 真实样本包（含源图、预览、uidmap、editor.config），已 gitignore |
| 本地解包产物（dex / 资源，体积大，已 gitignore） |
| `Transfer*.log`、`XF_device.log` | App 侧传输日志（已 gitignore） |
| `out_img/` | 解码导出的 PNG（可再生成） |
| `spp_terminal.jpg` | SPP 通道截图（传输相关；材料在本机 `待开发/`，不入库） |

## 纪律

1. 本目录的任何代码/文件**不得**被 `vfc/` 直接 import 或复制进产品
2. 本机反编译产物只对阅读开放：只准看结论，不准抄代码，任何反编译源码都不得进入产品仓库
3. 外部输入按许可证判定，见 [docs/external-sources.md](../docs/compliance/external-sources.md)；抓包属安装阶段，材料在本机 `待开发/`（不入库）
