# 样本位：小米手环 7 Pro（mi7pro）

放这个机型的**真实表盘包**，用于回归测试。

## 需要放什么

```
samples/mi7pro/
├── resource.bin          # 必需：表盘包本体
├── description.xml       # 建议：含 deviceType / size / watchOS
├── capability.json       # 建议：含 protocol / resolution / image_compress / image_fmt
├── uidmap.map            # 可选
└── editor.config.json    # 可选（做编辑器时需要）
```

## 从哪来

- 你自己用官方 App 安装的表盘，从 `Android/data/com.mi.health/files/WatchFace/` 里取（需授权）
- 或作者公开提供的包（必须取得作者许可后入库）

**不要把未授权的第三方付费表盘提交到仓库。** 只放你自有/授权的样本。

## 当前状态

- profile: `mi7pro` / rle=`v11` / 尺寸 `220x358`
- 状态: `planned`

## 加进去之后

```bash
python -m vfc verify samples/mi7pro/*.bin
```

全部 OK 就可以在 `profiles/devices.json` 里把 `status` 改成 `partial`（能解析），
打包通过后再改成 `ready`。
