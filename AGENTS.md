# Luna-first Engineering Rules

## CardScope source of truth

Before substantial CardScope work, read `docs/PRODUCT_PLAN.md` and follow its
phase order, source policy, data priority, UX rules, and release gates. Use
`docs/CROSS_DEVICE_SETUP.md` when preparing a new desktop or laptop. Do not
silently replace those decisions with data copied from a marketplace, social
site, or image search result.

To check the live site (https://cardseektcg.com), follow `docs/SITE_CHECK.md` and run
`node scripts/site-check.mjs`; do not write a new one-off checker.

Brand rabbit: anything that shows the CardScope rabbit (site, demo video,
social images) uses only the files listed in `docs/BRAND_RABBIT.md`. New poses
are generated from those references and checked against
`assets/brand/rabbit-model-sheet.jpg`; never invent a different-looking rabbit.

Use GPT-6 Luna Max as the primary model for normal coding, analysis, testing, review, and task orchestration. GPT-6 Sol is an on-demand advisor, not the default supervisor.

## Automatic routing

Before substantial work, silently choose the cheapest route that preserves quality:

1. `LUNA_LOCAL`: GPT-6 Luna Max handles the task in the primary thread when requirements are clear or delegation overhead would exceed the work.
2. `LUNA_PARALLEL`: GPT-6 Luna Max delegates at least two genuinely independent packets to `luna_worker` when parallelism materially improves speed or protects the main context.
3. `SOL_ADVISED`: GPT-6 Luna Max delegates one explicit hard decision to `sol_advisor`, receives a plan or ruling, then returns implementation to GPT-6 Luna Max.

Do not call GPT-6 Sol merely because a task is long or touches many files. Size creates GPT-6 Luna packets; uncertainty, risk, and reasoning difficulty justify GPT-6 Sol.

## Sol escalation gate

Call `sol_advisor` (GPT-6 Sol) only when at least one condition holds:

- requirements remain materially ambiguous or contradictory after targeted inspection;
- architecture, security, privacy, authentication, authorization, cryptography, payments, destructive migration, data integrity, distributed consistency, or breaking compatibility requires a decision;
- several plausible root causes remain after the cheapest discriminating checks;
- two evidence-based implementation attempts failed;
- final validation exposes an unresolved risk whose plausible failure cost is high.

Before calling GPT-6 Sol, provide:

- one decision question;
- relevant evidence already collected;
- constraints and non-negotiables;
- options considered, if known;
- the required return format: recommendation, rationale, risks, implementation constraints, and acceptance criteria.

GPT-6 Sol does not perform routine implementation. After its decision, GPT-6 Luna executes and validates the plan. Request GPT-6 Sol review at the end only when the final artifact still contains a high-risk judgment.

## Luna parallelism

Use `luna_worker` aggressively for independent implementation, tests, exploration, documentation, and mechanical changes. Parallelize only when:

- packets do not depend on each other's unfinished output;
- every packet has explicit scope and acceptance criteria;
- writable files are disjoint;
- one owner is assigned per writable file;
- the primary GPT-6 Luna Max thread can integrate and validate the results.

Do not spawn agents for trivial tasks. More agents consume more tokens and can increase coordination cost.

## Task packet

Every delegated packet must include objective, context, in-scope and out-of-scope files, constraints, acceptance criteria, exact validation, expected return, and escalation conditions.

Workers must stop on ambiguity, unexpected interface/dependency changes, security or data-integrity impact, unavailable validation, material scope expansion, or two failed attempts.

## Acceptance

The primary GPT-6 Luna Max thread owns integration and normal final acceptance. Inspect actual diffs and validation results; do not accept summaries alone. GPT-6 Sol owns only the difficult decision it was asked to make and any explicitly requested high-risk final review.

Never claim a model ran unless the agent activity or tool result identifies it. If a configured GPT-6 model is unavailable, report the limitation and use the best available safe route.

## 跨工具協作（Claude Code ↔ Antigravity）

適用於 Claude Code 與 Antigravity。上方 Luna／Sol 路由是 Codex 專用，這兩個工具略過。

1. 開始工作前先讀 `docs/AGENT_BATON.md`（短版接力棒）。`docs/HANDOFF.md` 超過 1000 行，只在需要查歷史時才讀相關段落，不要整份讀。
2. 每完成一個步驟：在 `docs/AGENT_BATON.md` 勾選任務、更新「已完成」與「下一步」，然後 commit 並 push，訊息寫清楚做了什麼。
3. 執行方只能勾選 `AGENT_BATON.md` 的任務，不改任務內容；遇到卡關、需求不明或要改計畫，寫進「卡住的地方」並停手，由規劃方處理。
4. 用量剩餘 5% 以下，或預期無法完成目前步驟時：不開始新步驟，先更新 `AGENT_BATON.md`（已完成、下一個確切步驟、未提交狀態、暫存檔位置）並 commit。
5. `docs/AGENT_BATON.auto.md` 是 hook 自動產生的 git 快照（已 gitignore），僅供參考，不要編輯。
6. 沿用 `docs/HANDOFF.md`「更新規則」：不 push 密鑰或本機產物；啟用新資料來源與花錢的設定仍需使用者確認。
