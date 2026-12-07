# project-edit-example（version 2：可编辑）

v1 的 [`../project-example/`](../project-example) 只演示「换图」。这里演示 M5 升级后的能力：

| 能力 | 工程字段 | 实际改动 |
| --- | --- | --- |
| 改坐标 | `edits[].set.x/y` | Layout `0x00000004` → (40,130) |
| 改字段 | `edits[].set` | DataItem `0x07000005`：刷新周期 500ms、`hideWhenOutRange`、区间值 [0,1,2] |
| 改微件 | `edits[].set` | Widget `0x09000000`：名字「我的卡路里」、跳转 `heartrate`、子项坐标 |
| 换图集 | `arrays[]` | ImageArray `0x03000006` → 7 帧（每帧一张 PNG） |
| 新增记录 | `add{}` | 新增 Image `#10`、ImageArray `#20`、两条 Layout 指向它们 |

```bash
python3 -m vfc build samples/project-edit-example/project.json -o /tmp/e.bin
python3 -m vfc rebuild /tmp/e.bin -o /tmp/e2.bin && cmp /tmp/e.bin /tmp/e2.bin   # 幂等
```

素材 `bg.png` / `badge.png` 与 v1 示例相同（仓库自己程序生成的几何图，非第三方素材），
所以这里放了一份副本；改素材请同时改两处。

实测（模板 `samples/O62/sample1.bin`）：产物 161,295 字节，10 处改动，`verify` 15/15。
