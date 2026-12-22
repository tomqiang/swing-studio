# B-1 — 保留完整原片

首页“导入时保留原片”默认关闭，按布布/一二各自保存设置。每次导入开始时
固定该设置；导入中不能切换。开启后，成功保存剪辑之前，将完整源视频按
原始字节复制到数据目录 `sources/<user-id>/`，计算 SHA-256，不转码原片。
同一用户、同一内容只保留一份，多个片段通过 `videos.source_id` 关联。
关联、来源记录与片段/检测证据在同一数据库事务中提交。保存失败或取消
不会新增档案；待处理保留机制和手机上传协议不变。

分析页可打开完整原片，或重新扫描：先显示同一原片的历史版本、检测边界、
保存边界与原因（都为原片秒数），再运行现有检测并显示新候选。必须人工
决定是否另存新剪辑，旧视频、分析及证据不被替换。重新扫描只比较检测
边界，不能宣称准确率。已丢失或校验不一致的原片会报错。

删除策略：**删除剪辑不删除完整原片**，即使最后一段剪辑被删除也是如此。
首页“打开原片文件夹”仍可访问该用户的原片。没有自动清理原片的功能。
原片会增加磁盘占用；备份应包含整个数据目录。旧记录 `source_id` 留空，
不会根据文件名猜测关联，也无法恢复先前已经清理的手机上传临时原片。

本任务不更改检测阈值、检测报告结构、结果统计、Stage 1 语义或手机协议。

## Windows validation — 2026-10-10
B-1: 125/125 unit tests passed (0 skipped), including real ffmpeg multi-clip import, exact source hash, rollback, ownership and corruption handling. Electron qa-source-archive.cjs passed in isolated synthetic data: preference, archive, remove input, rescan/history, cancel, delete retention, profile isolation and reload. Initial QA assertion incorrectly waited for a closed dialog to be visible (Timeout 30000ms); corrected to wait for hidden and reran successfully. This is not a real multi-swing accuracy evaluation. Real old-database migration remains blocked by SQLite 'database disk image is malformed'; no production migration was performed.

Changed files: .gitignore, source-archive.cjs, importer.cjs, store.cjs, main.cjs, preload.cjs, renderer/app.mjs, renderer/trim-import.mjs, scripts/package.cjs, scripts/qa-source-archive.cjs, tests/source-archive.test.cjs and this document.

