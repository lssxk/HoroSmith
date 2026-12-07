# 内置示例工程（自造素材）

- `manifest.xml`：O62 464×464，2 个普通样式 + 1 个 AOD；覆盖 8 类组件：
  Image / ImageArray / DataItemText / DataItemImageNumber / DataItemPointer /
  DataItemArcProgressBar / DataItemLineProgressBar / Widget。
- `resources/*.png`：**全部由 [`../../scripts/make-demo-assets.py`](../../scripts/make-demo-assets.py)
  程序化生成**（渐变背景、七段数字、指针、弧/线指示），没有使用任何第三方图片或表盘素材。
- `index.json`：App 导入时按这份清单读取资源（离线，从 APK 资产读取）。

重新生成：

```bash
python3 scripts/make-demo-assets.py     # 需要 Pillow（仅开发期）
```
