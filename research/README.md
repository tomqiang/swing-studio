# research/

非生产代码区。这里的东西用于可行性验证，不被 App 的任何判定路径引用，
结论以数据为准，验不出来就如实记录不可行。

- `club-tracking-spike.py` — 杆头追踪 spike（背景Plate轮廓极值法 + NCC 模板跟踪两种方法）
- `club-tracking-gt.json` — 两支真实 DTL 短片的人工杆头标注（目测级，±30–40‰，只够做可行性判断，不是校准集）
- `club-tracking-results.json` — spike 在本机（OpenCV headless）跑出的原始结果
- 结论与 240fps 评估协议见 `../docs/club-tracking-feasibility.md`

运行 spike 需要 opencv-python-headless + numpy（临时 venv 即可），
帧由 ffmpeg 从原片抽出（不改动原片），命令见 feasibility 文档。
