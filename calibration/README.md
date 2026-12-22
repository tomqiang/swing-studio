# 校准标注集（Calibration Set）

这里放的是**人工标准答案**：有人逐帧看过保存后的挥杆剪辑，把关键时刻和
Stage 1 的对错一条条记下来。评估脚本拿这些答案去比 App 存在数据库里的
检测/判定结果，算出机器到底差多少。没有这套答案，所有"准确率"都是空话。

- `manifest.json` —— 真实标注写这里（初始为空）。
- `manifest.example.json` —— 格式示例，里面的 videoId 是假的，别往这里填。
- 评估脚本：`scripts/calibration-eval.cjs`。
- 从已分析视频生成草稿、人工核对后导出及本机归档：[标注工作流](WORKFLOW.md)。

## 一条标注长什么样

```json
{
  "videoId": "在 App 资料库里这条剪辑的 id（UUID）",
  "label": "给自己看的名字，可选",
  "labeledBy": "谁标的",
  "labeledAt": "2026-10-12",
  "markers": { "address": 0.80, "top": 1.30, "impact": 1.56 },
  "settled": 0.07,
  "stage1": {
    "checkPerformed": "done",
    "clubheadPosition": "outside",
    "clubface": "sky"
  },
  "notes": "可选备注"
}
```

字段规则：

| 字段 | 含义 |
|---|---|
| `videoId` | 必填。就是要评的那条剪辑在数据库里的 id。 |
| `markers.address/top/impact` | 人工逐帧定的三个时刻，**剪辑内秒数**。不需要冻结评估的样本可以整段省略。 |
| `settled` | 人工定的站定点（剪辑内秒数）。没标就写 `null`，这一条自动跳过冻结评估。 |
| `stage1.checkPerformed` | `done` / `not_done` / `unclear`：这一杆到底有没有真做腰高停顿检查。 |
| `stage1.clubheadPosition` | `outside`（杆头在手外侧，正确）/ `inside`（跑到手内侧）/ `unclear`。 |
| `stage1.clubface` | `square`（杆面正常）/ `sky`（杆面朝天）/ `unclear`。看不清就诚实写 `unclear`，不要猜。 |
| `stage1.verdict` | 可选。写了就以它为准（`PASS`/`FAIL`/`UNCERTAIN`）；不写则由评估脚本按分量推导：没做检查或任一分量 unclear → UNCERTAIN；杆头在内侧或杆面朝天 → FAIL；其余 → PASS。 |

**时间基准**：所有时间都是剪辑内秒数，也就是播放器里看到的那个时间。
检测报告在数据库里存的是源视频秒数，评估脚本会自动减去 `videos.source_start`
换算回来再比，不用标注的人操心。

## 怎么标（流程）

1. **谁标**：教练，或对着关键帧核对过的用户本人。标注的人要在
   `labeledBy` 里留名——以后一致率有争议，先看是谁标的。
2. **用什么看**：在 App 里打开这条剪辑的分析页逐帧步进到 address / top /
   impact / 站定点，读播放器时间；也可以用任意能逐帧的播放器打开导出的
   剪辑文件。Stage 1 的三个分量对着腰高关键帧看：有没有停顿、杆头在手的
   哪一侧、杆面朝向哪里。
3. **纪律**：标的是"你眼睛看到的事实"，不是"你觉得 App 应该判什么"。
   看不清就写 `unclear`/`null`——硬猜的答案会把一致率算脏，比缺一条更坏。
4. 标注只写进 `manifest.json`，不要改 App 数据库。

## 攒多少算够

- 第二段定下的门槛是 **20 杆**（`MIN_CALIBRATION_SAMPLES = 20`，见
  `renderer/stage-observations.mjs`）：某个观察阶段（Stage 2–4）要从
  "只观察"切换到"下判定"，前提是至少 20 杆已确认分析的挥杆被人工核对过。
- 这 20 杆不是随便凑数：应覆盖不同机位（尤其 DTL）、不同光线、好球和坏球
  都要有；全是同一天同一个机位的 20 杆，校准出来的阈值只能管那一天。
- Stage 1 的一致率同理：可比样本少于约 20 条时，只看混淆表找系统性偏差，
  不要拿百分比下结论。
- 标注集只增不删：算法升级后用同一套答案重跑评估，才能看出是真进步
  还是换了种错法。

## 怎么跑评估

先关掉 App（避免数据库被占用），然后在仓库根目录：

```powershell
node scripts/calibration-eval.cjs `
  --manifest calibration/manifest.json `
  --db "$env:LOCALAPPDATA\SwingStudio\studio.sqlite" `
  --out calibration/report.json
```

只看某一个档案的数据时加 `--user <userId>`。脚本只读打开数据库，不写任何东西。

## 报告怎么读

报告 JSON（和控制台摘要）有四节：

1. **检测边界（detection）**：`top` / `impact` 的绝对误差中位数和最大值
   （秒）。`missingReport` = 标了 markers 但库里没有自动检测报告的条数；
   `missingEvents` = 有报告但没存事件时间（如人工报告）。中位误差看典型
   水平，最大误差看最坏情况——设计阈值/容差时用最大误差说话。
2. **冻结（freeze）**：站定点误差和冻结时长误差。`missingSystem` 多，
   说明多数样本的分析里根本没有站定点（旧分析、基线未确认等），先补分析
   再谈精度。
3. **Stage 1 一致率（stage1Agreement）**：`confusion` 是 3×3 混淆表
   （行 = 人工结论，列 = App 判定），`agreementRate` 是对角线比例。看表
   比看百分比重要：比如人工 FAIL 全被判成 UNCERTAIN，通常是前置条件
   （机位/帧率/时间基线）太严，而不是判定逻辑错。
4. **Stage 2–4 覆盖率（observationCoverage）**：观察期**没有对错**，只报
   每阶段在标注样本上"测得出值"的比例和不可测原因分布
   （`NO_RECORD` = 还没对这杆记录过观察值）。覆盖率低先解决拍摄/记录
   流程，不要动算法阈值。

样本为 0 时脚本正常输出"无样本"，退出码仍是 0——空标注集是合法状态。
