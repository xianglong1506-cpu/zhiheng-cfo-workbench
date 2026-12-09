# PROGRESS.md — 智衡·集团财务总监工作台

## 1. 任务目标
以 100% 原创、零外部依赖的 Node.js 全栈架构，逐模块打磨《智衡·集团财务总监工作台》，在支持 77 人内网协同、37+ 集团公司账套、多 ERP（含浪潮）原生 Excel 导入与物理双 SQLite 脱敏的基础上，逐一对齐各核心业务模块的 UI 交互与实务功能。

---

## 2. 已完成的部分

### 2.1 基础架构、多主体建账与 11 个月多表测试数据
- `server/db.mjs`：完成主库 `workbench.sqlite` 与脱敏副本库 `workbench-masked.sqlite` 双库架构、40 套账套（含 37 家集团公司 + 示例账套）、RBAC+RLS 行级权限表及 `ai_sessions` / `ai_messages` 表结构。
- `server/importer.mjs`、`server/finance-engine.mjs`、`server/alert-engine.mjs`、`server/xlsx-docx.mjs`：完成浪潮双行合并表头与标准模板解析、分(INTEGER)精算、辅助核算明细级往来重分类（合同负债/预付款项）、55 条预警规则计算、集团合并与平行报表、Excel/Word 导出。
- `server/seed-and-stress.mjs`、`server/seed-baikuang-11m.mjs`：完成吉利百矿集团有限公司(本部)（`code='9438'`）`2026-01` 至 `2026-11` 全套多表模拟数据与 `2026-11` 真实导入数据（2,386 行 / 753 张凭证）的幂等建账，11 个月余额表与跨月勾稽 0.00 差额。

### 2.2 已完成 UI/交互精修的业务模块（按模块隔离完成）
1. **经营看板（`dashboard`）** — 修改 `public/styles.css`、`public/charts.js`、`public/views.js`、`public/app.js`
   - 顶部胶囊滑块页签（240ms 滑动、`经营总览 / 利润分析 / 资金与往来 / 部门与项目` 局部无闪烁切换）。
   - 6 类 SVG 图表改为纯悬停交互（竖直虚线准星 + 白色悬浮提示卡 + 图例点击显隐 + 300ms 生长动效 + 圆环 3px 白缝/右侧竖排图例），图表上取消点击跳转以防误触。
   - KPI 环比/同比采用中国习惯语义色（利好红 `.delta-good`、警示绿 `.delta-warn`），修复流动/速动比率趋势图 Y 轴单位为 `倍`。
2. **报表与穿透（`statements`）** — 修改 `server.mjs`（`/api/statements` 兼容 `slots` 与 `elapsedMs`）、`public/styles.css`、`public/views.js`、`public/app.js`
   - 顶部操作区（财务报表原表对比 / 手工调整 / 导出 Excel）、`资产负债表 / 利润表` 大卡片切换。
   - 支持最多 12 个可左右排序的期间卡（单月/本年累计/季度/月末/期初）、快捷添加行、4 列筛选项（对比基准/金额单位/小数位数/余额期间）、`差额` / `变动比例` 比较列、耗时展示及 L1–L4 穿透。
3. **序时账查询（`journal`）** — 修改 `public/styles.css`、`public/views.js`
   - 单行精简圆角筛选卡（期间范围 `至`、科目、摘要、核算项目、凭证号、金额区间、方向、不看结转凭证、查询/清空）与分录/凭证/借贷合计条。
4. **预警中心（`alerts`）** — 修改 `public/styles.css`、`public/views.js`、`public/app.js`
   - 右上胶囊页签（预警 / 规则设置 / 白名单 / 结账清单）、4 卡可点击严重度统计行 + `重新运行`、视角/状态胶囊与 `显示已消除` 开关。
   - 三态降噪说明卡（`月中 / 结账前 / 已结账` 切换）与左色条预警卡片流（指标芯片、穿透查看、自查备注、已处理/忽略/加白名单/问 AI）。
5. **AI 工作台（`ai`）与脱敏引擎** — 修改 `server/db.mjs`、`server/ai-desensitizer.mjs`、`server.mjs`、`public/styles.css`、`public/views.js`、`public/app.js`
   - 上线 `提问 | 公司背景 | 脱敏规则 | AI 接口 | 离线还原` 5 页签。
   - `提问`：三栏布局（左侧 SQLite 多轮历史 + 中间真实视图悬停看原文 + 右侧淡暖黄脱敏视图），支持无 API Key 闭环（一键复制脱敏提问包 → 粘贴外部 AI 回复自动还原写入左侧对话）。
   - `公司背景`：行业模板一键填入（含百矿集团总部预设）、公司背景与分析偏好、`特殊会计口径与人工纠偏清单`。
   - `脱敏规则`：两段式金额系数（`0~1 脱敏系数 × 量级` + 随机系数 + 100 万示例）、默认关闭凭证摘要发送、不可关闭的 PII 占位清洗、客户/人员/供应商/部门分维度代号/原名切换、自定义关键词、脱敏字典搜索与单条调整、脱敏副本库重新生成与泄露自查（`POST /api/ai/leak-check`）、实时打码沙盒（`POST /api/ai/test-mask`）。
   - `AI 接口`：5 家服务商卡片、拉取模型列表（`POST /api/ai/models`）、测试连通性（`POST /api/ai/test-conn`）、动态 3 步获取密钥指引。

### 2.3 源码归档
- 已在项目根目录生成干净源码包 `cfo-workbench-src.zip`（173 KB，仅含源码、Mock 种子脚本与配置文件）。

---

## 3. 当前进行到哪一步 & 下一步具体要做什么

- **当前状态**：已完成 `经营看板`、`报表与穿透`、`序时账查询`、`预警中心`、`AI 工作台` 5 个模块的逐项精修，全量语法检查与校验脚本均通过；等待用户指定下一个要精修的模块，以及完成 GitHub 远程仓库绑定与推送。
- **下一步（按用户后续指令择一或依次推进）**：
  1. **报告导出（`report`）**【未完成】：升级 Word 所见即所得预览 + 右侧脱敏审阅栏、逐段生成/编辑、封面配置、自定义模板保存与图表内嵌 `.docx`。
  2. **数据导入（`import`）、首页（`home`）、集团合并（`consol`）、设置（`settings`）**【未完成】：按用户逐模块指令精修 UI 与交互（如 4 类标准模板下载、ERP 导出指引弹窗、科目表仅看未识别筛选等）。
  3. **滚动预测 & 龙卷风敏感性沙盘（可选扩展）**【未完成】：基于原生 Node.js 实现多维滚动预测与带公式 Excel 导出。

---

## 4. 已经定下来的关键决策、结论和口径

1. **逐模块严格隔离改造**：每次只改用户明确指定的模块，严禁连带改动已完成模块的布局与逻辑。
2. **零外部依赖技术栈**：纯 Node.js ESM（`node:sqlite` / `node:http` / `node:zlib` / `node:crypto`）+ 原生前端 JS/CSS/SVG，不使用 `npm install` 第三方包或外部 CDN。
3. **金额与勾稽口径**：全系统统一以 `分(INTEGER)` 精算存储，任何导入、跨月期初期末及合并报表须保持 `0.00` 差额。
4. **图表与视觉口径**：
   - 图表采用纯悬停交互（无点击跳转），KPI 卡片保留点击穿透。
   - 中国财务习惯语义色：利好为红（`#DC2626`）、警示为绿（`#059669`）；`exp_rate`、`debt_ratio`、`ar`、`ap` 下降为利好。
5. **AI 安全与无 Key 可用口径**：
   - AI 仅可查询物理隔离的 `workbench-masked.sqlite`，PII 清洗不可关闭，凭证摘要默认不发送。
   - 必须保证未配置 API Key 时可通过“脱敏提问包复制 + 外部回复粘贴还原”完整走通。

---

## 5. 还没解决的问题、已知的坑和注意事项

1. **GitHub 远程仓库已绑定并推送**：私人仓库为 `git@github.com:xianglong1506-cpu/zhiheng-cfo-workbench.git`（`main` 分支）。
2. **运行期数据目录不可提交**：`data/` 目录下的 `workbench.sqlite`、`workbench-masked.sqlite`、WAL/SHM、快照及日志属运行期数据，已通过 `.gitignore` 排除。
3. **已知代码坑点（已修复，后续修改须注意避坑）**：
   - `tests/verify_all.mjs` 对 `2026-03` 集团合并资产断言依赖 `9438`（吉利百矿本部）的 `2026-03` 数据（`included=1`），修改种子数据后须同步跑全量校验。
   - `server/ai-desensitizer.mjs` 中 SQLite 字符串拼接必须使用单引号 `' '`，不可使用双引号 `" "`。
   - 金额脱敏正则需将千分位逗号与小数部分整体分组 `((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)`，避免 `3,200.00` 被拆段替换。

---

## 6. 启动方式与验证方法

- **启动服务**：
  - 方式一：`node server.mjs`（默认监听 `3080` 端口）
  - 方式二：`npm start`
  - 方式三：macOS 双击 `启动工作台.command`
- **语法检查**：
  ```bash
  node --check server.mjs server/db.mjs server/ai-desensitizer.mjs server/alert-engine.mjs server/finance-engine.mjs server/importer.mjs server/xlsx-docx.mjs server/seed-and-stress.mjs server/seed-baikuang-11m.mjs public/charts.js public/views.js public/app.js public/bi-grid.js
  ```
- **全量自动化校验**（0.00 误差 + 压测 + 脱敏检查）：
  ```bash
  node tests/verify_all.mjs
  ```
  （或 `npm run verify`）
- **AI 脱敏与泄露自查接口**（服务运行于 `http://localhost:3080` 且已登录后）：
  - `POST /api/ai/leak-check`（预期 `leakCount: 0`）
  - `POST /api/ai/test-mask`（验证公司名/金额/PII 占位替换）
