# samples/ —— 回归样本位

每个机型一个目录，放该机型的真实表盘包，供 `tests/golden.py` 与 `vfc verify` 使用。

```
samples/<device-id>/
├── resource.bin          # 必需
├── description.xml       # 建议（deviceType / size / watchOS）
├── capability.json       # 建议（protocol / image_compress / image_fmt）
└── README.md             # 该机型的说明
```

## 为什么 `.bin` 不进 git

1. 体积（单包 200 KB ~ 1.7 MB）
2. 版权：表盘包的图像属于作者

所以 `.gitignore` 里排除了 `samples/**/*.bin`，只提交 README。
本地/CI 需要时再放置，或用脚本拉取。

## 必需的样本数量

每个机型 **3 个以上、风格不同**的包（纯图、带数字、带动画/AOD），
才能覆盖到索引色 / 灰度 / 图集 / AOD 这几条分支。
