# Slit Weave 404_6 交件报告：缺方向位同源帧的方向归属与合片

任务分支：`gsb_solo_404_6` ｜ 板：`step-plate`（4×8，三色公式见 `src/plate.mjs`）
结论先行：**12 帧缺方向位批次得到唯一自洽归属，12/12 全部 resolved、0 争议帧；据此重新采纳原格第 1–6 行，交付完整合片 PNG + 来源 CSV + 可回导会话；中心 2 正读与回扫倒头同中心读已同组完成「蓝色边纹 → 对称边纹」两阶段标注，两次回执均在新归属上重新验讫 accepted。**

---

## 1. 方向归属结果（4096 种 0°/180° 组合中唯一零冲突解）

| 条带 | 台座中心 c | 归属方向 | 规范帧号 | 角色 | 精确坐标签 |
|---|---|---:|---:|---|---|
| F01 | 1 | **0°** | 1 | 正程 | `tag-F01-g-anchor` 满足，钉死 0° |
| F02 | 2 | **0°** | 2 | 正程 · 中心2正读（本组） | 蓝边标签褪色（D0/D3 二选一） |
| F03 | 3 | **0°** | 3 | 正程 | 精确标签满足 |
| F04 | 4 | **0°** | 4 | 正程 | 精确标签满足 |
| F05 | 5 | **0°** | 5 | 正程 | 精确标签满足 |
| F06 | 6 | **0°** | 6 | 正程 | 精确标签满足 |
| R06 | 6 | **180°** | 7 | 真转头后回扫 | 精确标签满足，钉死 180° |
| R05 | 5 | **180°** | 8 | 回扫倒头 | 精确标签满足 |
| R04 | 4 | **180°** | 9 | 回扫倒头 | 精确标签满足 |
| R03 | 3 | **180°** | 10 | 回扫倒头 | 精确标签满足 |
| R02 | 2 | **180°** | 11 | 回扫倒头 · 同中心2（本组） | 蓝边标签褪色（D0/D3 二选一） |
| R01 | 1 | **180°** | 12 | 回扫倒头 | 精确标签满足 |

求解器对全部 2¹²=4096 个归属做穷举，代价元组为 `[坐标签违约数, 冲突原格键数, 冲突观测对]`：

- 最优代价 `[0, 0, 0]`，**最优解数量 = 1，零冲突解数量 = 1**（mask `111111000000`，即 F01–F06 全 0°、R06–R01 全 180°）。
- 任一单帧翻转都会破坏整幅：例如把 R02 单独翻成 0°、其余帧保持真归属，立即产生 **12 个冲突原格键、16 个冲突观测**；即便允许其余帧随动重排，R02 改向仍至少新增 **8 个冲突键**。F02/R02 因持褪色标签、无精确标签硬钉，正是靠这种整幅互锁被唯一确定。
- 求解器只使用 `src/sensor.mjs` 的权威几何 `point()`、帧读数与标签约束，**不读取答案键**；求解后用封存的 `gsb404/data/ground-truth.json` 独立比对，12/12 一致（见 `gsb404/out/verification.json` 的 `truthCheck`）。

几何依据（`src/sensor.mjs:4`）：0° 时 `x=detector、y=center+offset`，R/G/B 偏移为 −1/0/+1；180° 时 `x=W−1−detector、y=center−offset`，行列同时反转。同中心的正读与倒头回读因此在同一原格线上呈逆序互证（见第 3 节）。

## 2. 坐标签：只重读一次，褪色项按对称覆盖处理

- 标签卡 `gsb404/data/label-card.json` 在整条流水线中**只被读取一次**（`run-pipeline.mjs` 单次 `readFileSync`），读取事件记录在 `gsb404/out/label-reread-log.json`（`readCount: 1`）。解析后的约束一次性进入穷举，不存在反复看标签、试凑归属。
- 10 张清晰可相信的标签锚定在「同一原格列 x=1 的 G 行」：中心 c 处，0° 用 D1 读到 `(1,c,G)`，180° 用 D2 读到 `(1,c,G)`——同一原格点在两种朝向下落在不同探测器，标签因此独立钉死对应帧方向；10 张全部 `satisfied=true`、`pinnedHeading` 与归属一致。
- 2 张褪色标签是本组 F02/R02 的**蓝色边标签**，仅剩「我圈出的两个探位」信息，即边缘对 **D3 与 D0**（README 明确记载的探测器陷阱：回执填 D3 落在 `(0,1)` 得 172，填 D0 字段全对却落在另一边缘 `(3,1)` 得 133）。
- 对褪色项**不强制二选一归属**：在唯一自洽归属下，两个候选探位的原格读数都被整幅网格独立确认（R02 的 B 行完整覆盖 y=1 的 x=0..3）。处置策略为 `symmetric-coverage`——用对称边纹同时标记两个探位，而不是沿用上次验讫的单侧 D3 戳记。

## 3. 中心 2 同组证据（F02 正读 × R02 倒头回读）

下表数值全部由 `src/sensor.mjs` 的 `expose/point` 从原板生成，与 `delivery/c2-group.json` 的 `mappedCells` 一致：

**F02 = 0° / center 2（中心2正读）**

| 探测器 | R（落 y=1） | G（落 y=2） | B（落 y=3） |
|---|---|---|---|
| D0 | (0,1)=30 | (0,2)=58 | (0,3)=156 |
| D1 | (1,1)=37 | (1,2)=69 | (1,3)=143 |
| D2 | (2,1)=44 | (2,2)=80 | (2,3)=130 |
| D3 | (3,1)=51 | (3,2)=91 | (3,3)=117 |

**R02 = 180° / center 2（回扫倒头同中心读，规范帧 #11）**

| 探测器 | R（落 y=3） | G（落 y=2） | B（落 y=1） |
|---|---|---|---|
| D0 | (3,3)=91 | (3,2)=91 | **(3,1)=133** |
| D1 | (2,3)=84 | (2,2)=80 | (2,1)=146 |
| D2 | (1,3)=77 | (1,2)=69 | (1,1)=159 |
| D3 | (0,3)=70 | (0,2)=58 | **(0,1)=172** |

互证要点：R02 的 G 行按 D0→D3 给出 `(3,2)..(0,2)` 的 `[91,80,69,58]`，恰为 F02 G 行 `[58,69,80,91]` 的逆序——同一原格行 y=2 的同色证据在方向变化后重新核格完全一致。蓝色边锚点 `(0,1,B)=172` 仅由 R02 D3 B 这一条观测直接提供，因此它的方向归属必须由整批一致性担保（已满足），不能直接沿用旧会话戳记。

## 4. 蓝色边纹 → 对称边纹（两阶段产物，像素级核验）

图像由 `gsb404/tools/edge-images.mjs` 把采纳的 4×6 合片最近邻放大 26× 并绘制织边纹样，PNG 经自研编码器写出、再解码逐像素比对（全部 `roundTripExact=true`）：

1. **阶段一 `delivery/step-plate-edge-blue.png`（蓝色边纹）**：仅在 x=0 左边缘绘制一条钴蓝织边（交替深蓝/钴蓝底 + 浅蓝中脊 + 蓝色织点），并用天蓝粗框标出蓝色回执锚点——合片第 0 行第 0 列 = 原格 `(0,1)`，即 R02 D3 B = **172**。像素断言：左锚点框线 300 个标记色像素，右锚点区域 0 个；右侧无蓝带。
2. **阶段二 `delivery/step-plate-edge-symmetric.png`（对称边纹，最终交件）**：把单侧蓝边换成关于画幅中轴**像素镜像对称**的双蓝边——左带对应 D3→`(0,1)`=172，右带对应 D0→`(3,1)`=133，两个锚点都加框。像素断言：左右锚点框各 300 像素；两条织带各含钴蓝 684 / 深蓝 684 / 浅蓝脊 336 像素；两带逐像素镜像比对 2496 个像素 **0 失配**。
3. 对照图 `delivery/step-plate-edge-compare.png`（350×204）并排展示两阶段；几何与颜色清单见 `delivery/edge-markings-manifest.json` 与 `delivery/c2-group.json`。

## 5. 重新核原格与独立回执（不沿用上次验讫）

方向归属确定后，所有帧以恢复的方向位经 bench 自身 `act({type:'attach-frame'})` 重建运行（帧号按附件顺序为 1–12，R02 恰为 #11，与既有测试的规范配对运行同构），再走 `reconstruct → adopt → receive`：

- 完整原格区间：`model.ranges = [{start:1,end:6}]`；采纳 `{plateId:'step-plate', start:1, end:6, width:4, height:6}`（六行 Step plate 交件）。
- 蓝色边回执（在**新归属重建的模型**上重新校验，非继承旧 verdict）：
  `{plateId:'step-plate', heading:180, center:2, detector:3, channel:'B', value:172}` 对目标 `(0,1,B)` → **accepted**，`actual={x:0,y:1}, expected=172`。
- 对称边回执：`heading:180, center:2, detector:0, channel:'B', value:133` 对目标 `(3,1,B)` → **accepted**，`actual={x:3,y:1}, expected=133`（证明 D0 是真另一边而非字段巧合）。
- 导出会话 `delivery/slit-weave-step-plate-session.json` 经 `src/session.mjs` 的 `unpack` 重放（等价于网页「Import session」）：12 帧、采纳 1–6、回执 verdict **accepted**。
- 原生合片 `delivery/step-plate-rows-1-6.png`（4×6 RGBA，首像素 `[30,49,172,255]`，与 `test/bench.test.mjs` 的交付断言一致）；逐行解码值与原板公式完全相符。
- 来源台账 `delivery/step-plate-color-sources.csv`（129 行，含每条观测的 plate/x/y/channel/value/frame/center/head/detector/origin），其中保留 `step-plate,0,1,B,172,11,2,180,3,...` 与 `step-plate,3,1,B,133,11,2,180,0,...`。

## 6. 争议帧策略：本批 0 争议；部分交件通道已验证

流水线默认只把 `status:'resolved'` 的条带放入交件运行；`unconstrained`（全空读数）、`ambiguous`（最优解间不一致）、`disputed`（冲突键中的少数异常值或平手冲突）一律隔离，并由 `resolveWithQuarantine` 迭代摘除 implicating 帧后重解，保证剩余原格仍整幅一致。新增测试 `test/gsb404-6.test.mjs` 用两个反例验证：

- 全 null 条带 → `unconstrained`、不入运行；
- 在 R02 副本上把 `(0,2,G)` 的 58 改成 200（该键另有 F02/R02 两条 58 互证）→ 仅 BAD 被判定 `disputed/outlierCount=1`，F02/R02 仍 resolved；隔离 BAD 后重解为干净 12 帧，rows 1–6 照常采纳、172 回执仍 accepted。

本批真实数据没有任何争议帧，因此按题意交付**完整合片**；若现场出现不可归因帧，同一工具链会自动给出「由真实证据支持的部分交件」（只采纳模型中连续完整且无冲突的行区间，bench 的 `adopt` 本身也拒绝不完整区间）。

## 7. 测试与复现

```bash
# 基准 + 新增 5 项 404_6 回归（共 35 项，全部通过）
node --test --test-reporter=tap

# 从 bench 原板物化缺方向位批次 + 标签卡 + 封存答案键
node gsb404/tools/make-batch.mjs

# 单次读标签 → 穷举归属 → 重建/采纳/双回执/出图/写全部交件
node gsb404/tools/run-pipeline.mjs
```

网页复核：`python3 -m http.server 8000 --bind 127.0.0.1` 后打开 `http://127.0.0.1:8000`，用「Import session」导入 `delivery/slit-weave-step-plate-session.json`，即可看到 12 帧证据、采纳行 1–6 与 accepted 回执。

## 8. 交件清单（`/workspace/delivery/`）

| 文件 | 内容 |
|---|---|
| `REPORT.md` | 本报告 |
| `step-plate-rows-1-6.png` | 原生合片 4×6（采纳原格 y=1..6） |
| `step-plate-color-sources.csv` | 全通道来源台账（128 条观测来源） |
| `slit-weave-step-plate-session.json` | 可回导的完整会话（源板+12 实际操作帧+采纳+回执） |
| `receipt.json` | 蓝色边 172 与对称边 133 两条回执及 verdict |
| `c2-group.json` | 中心2同组定义、两阶段边纹清单、F02/R02 全部映射单元格、褪色标签处置 |
| `step-plate-edge-blue.png` | 阶段一：蓝色单边边纹（168×204） |
| `step-plate-edge-symmetric.png` | 阶段二：对称双边边纹（168×204，最终标注） |
| `step-plate-edge-compare.png` | 两阶段对照（350×204） |
| `edge-markings-manifest.json` | 标注几何/颜色/锚点元数据 |
| `orientation-ledger.json` | 12 帧归属、代价裕度、标签约束、4096 解景观 |

分析工作区 `/workspace/gsb404/`：`tools/`（`lib.mjs` 求解/流水线、`png.mjs` 编解码与画笔、`edge-images.mjs` 边纹、`make-batch.mjs`、`run-pipeline.mjs`、`explore.mjs`）、`data/`（`batch-headingless.json`、`label-card.json`、`ground-truth.json`）、`out/`（`verification.json`、`orientation-ledger.json`、`resolved-frames.json`、`label-reread-log.json`）。回归测试：`/workspace/test/gsb404-6.test.mjs`。
