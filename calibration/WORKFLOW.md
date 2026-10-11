# 从分析记录到人工标注（B-3）

在关闭 App 后备份数据库，只对副本操作。真实草稿、标注及报告保存在 `calibration/local/`（Git 忽略），不要上传个人数据。每次用新文件名，工具不会覆盖已存在的输出。

```powershell
node scripts/calibration-draft.cjs --db <backup.sqlite> --user <档案ID> --out calibration/local/draft-001.json
```

脚本只读所选档案已分析视频。`systemProposal` 预填系统的剪辑内 markers 和站定点供参考；人工 `markers`、`settled`、Stage 1 留空，避免系统答案变成人工金标准。无效分析 JSON 会记录警告；缺失时间留 null，不猜。

对照原视频逐帧核对每条 `entries`：

1. 在人工 `markers` 填 address/top/impact（剪辑内媒体秒数）；不标这一项时三个都留 null。settled 如可见则填站定时刻，必须早于 address。
2. 按 README 的口径填 Stage 1；看不清用 unclear/null。不要照抄系统建议来制造一致率。
3. 填 `labeledBy` 和 `labeledAt`，把 `reviewStatus` 改为 `reviewed`。不采用的条目明确改为 `excluded`。

```powershell
node scripts/calibration-draft.cjs --draft calibration/local/draft-001.json --out calibration/local/reviewed-001.json
node scripts/calibration-eval.cjs --manifest calibration/local/reviewed-001.json --db <backup.sqlite> --out calibration/local/report-001.json
```

导出验证标注人、日期、时间先后和枚举；未核对条目拒绝导出。评估器拒绝草稿，沿用所选档案，输出检测、冻结、Stage 1 一致率、Stage 2–4 覆盖率四节报告。旧版 version 1 人工标注仍兼容。报告不能覆盖旧文件。空样本仍是四节“无样本”，不代表已校准。

本工具不能验证人是否确实看过视频，人工核对责任仍由标注者承担。Stage 2–4 保持 provisional；工具不会自动解锁阶段。每阶段 20 杆及稳定性评估仍是独立前提。

## 验证记录（2026-10-11）

B-3 基础测试 126/126 通过，0 skip。新增用例覆盖档案隔离、数据库只读、坏 JSON、人工与系统字段分离、草稿拒绝、纠正时刻、非法值、去重、空样本和输出防覆盖。开发时新增 fixture 缺 angle，报 `Error: 无效的拍摄机位。`；补合法机位后清理重复关闭报 `Error: database is not open`；修正 fixture 和清理后全套通过，没有修改或跳过既有测试。

真实校准标注尚未提供，因此没有真实一致率报告，也没有将任何阶段标为 calibrated。磁盘上仍有原有剪辑，但旧库记录异常，详见交接报告；不能用自动恢复或自动标注伪装人工样本。

改动文件：scripts/calibration-draft.cjs、scripts/calibration-eval.cjs、tests/calibration-draft.test.cjs、calibration/WORKFLOW.md、calibration/README.md、.gitignore。

后续旧库兼容验证：关闭 App 后的新备份暴露 pre-trimming 表结构，评估器原文失败为 `Error: no such column: source_start`。读取时检查列，缺失偏移返回 null，不修改数据库；增加回归用例后 **127/127** 测试通过。A-10 对该备份的空 manifest 已成功输出四节无样本报告，保存在忽略的 calibration/local/empty-old-db-20261011.json。这只验证空样本兼容性，不表示旧视频记录恢复。

