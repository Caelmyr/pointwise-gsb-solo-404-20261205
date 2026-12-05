# GSB solo 404_6 — 交件入口

任务：为导入的缺方向位 Step-plate 同源帧批次（方向仅 0°/180°）按三色探位几何与台座位置求自洽归属，交付合片或证据支持的部分交件；中心 2 正读与回扫倒头同中心读同组，先标蓝色边纹、再换对称边纹；方向变更后重新核原格。

**结果一句话**：12 帧在 4096 种归属中存在唯一零冲突解（F01–F06=0°，R06–R01=180°），12/12 resolved、0 争议；已重新采纳原格 rows 1–6 并在新归属上复验回执 `step-plate / 180° / center 2 / D3 / B / 172 = accepted`，对称边 D0/B/133 亦 accepted；蓝色单边边纹已升级为像素镜像对称的双边边纹。35/35 测试通过（原 30 + 新增 5）。

完整报告与全部产物见 **[`delivery/REPORT.md`](delivery/REPORT.md)**。

关键产物：

- `delivery/step-plate-rows-1-6.png` — 六行合片（4×6 原生像素）
- `delivery/step-plate-edge-blue.png` → `delivery/step-plate-edge-symmetric.png`（+ `step-plate-edge-compare.png`）— 两阶段边纹
- `delivery/slit-weave-step-plate-session.json` — 可经网页「Import session」回导
- `delivery/step-plate-color-sources.csv` — 来源台账
- `delivery/receipt.json` / `delivery/c2-group.json` / `delivery/orientation-ledger.json`
- `gsb404/out/verification.json` — 机器核验记录（含封存答案键 12/12 比对、PNG 往返、回执）
- `test/gsb404-6.test.mjs` — 本任务回归测试

复现：

```bash
node --test --test-reporter=tap
node gsb404/tools/make-batch.mjs
node gsb404/tools/run-pipeline.mjs
```
