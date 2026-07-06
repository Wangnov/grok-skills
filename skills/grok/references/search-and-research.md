# 搜索与大批量调研

有两条路，按凭证情况选：

| 路径 | 凭证 | 特点 |
|---|---|---|
| **grok headless 内置搜索** | 登录态（免费） | `web_search`/`x_search` 内置，适合调研、可交给 subagents 并行 |
| **`grok-search.mjs`** | `XAI_API_KEY`（付费 API） | JSON-first、结构化引用、精确域名/账号/日期过滤 |

> 当前环境若只有登录态、无 `XAI_API_KEY`：**调研走 grok headless**；`grok-search.mjs` 需先配 key。

---

## 一、结构化搜索：`grok-search.mjs`（JSON-first + 引用）

需要 `XAI_API_KEY`（环境变量，或工作目录的 `.env.local` / `.env`）。走 `https://api.x.ai/v1/responses` + server-side `web_search`/`x_search`。

```bash
node scripts/grok-search.mjs "谁赢得了最近一届世界杯" --mode auto
node scripts/grok-search.mjs "xAI 最新发布" --mode x --allow-handles @xai --from 2026-01-01
node scripts/grok-search.mjs "RAG 最佳实践" --mode web --allow-domains arxiv.org,github.com --format text
```

| 参数 | 说明 |
|---|---|
| `--mode auto\|web\|x` | 搜索面：两者 / 仅网页 / 仅 X（默认 `auto`） |
| `--max-turns 1..10` | 检索轮数（默认 3） |
| `--allow-domains` / `--exclude-domains` | 域名白 / 黑名单（逗号分隔，互斥） |
| `--allow-handles` / `--exclude-handles` | X 账号白 / 黑名单（`@handle`） |
| `--from` / `--to` | 日期范围 `YYYY-MM-DD` |
| `--format json\|text` | 默认 `json`（含 `answer` + `citations` + `tool_usage`） |
| `--links-only` | 只要引用链接，不要正文 |

输出契约：`{ok, schema_version, query, mode, answer, citations:[…], filters, tool_usage}`。能力边界见 [xai-search-capabilities.md](xai-search-capabilities.md)。

自测：`node scripts/search-selftest.mjs`（本地）/ `--live`（需 key，打真实请求）。

---

## 二、登录态调研：grok headless（免费，无需 key）

grok 会话默认带 `web_search`；`web_fetch` 需 `GROK_WEB_FETCH=1`。适合"边搜边推理、产出报告"：

```bash
grok -p "调研 2026 年 AI 视频生成的主要玩家与定价，用 web_search 交叉核对，输出带引用的 Markdown 到 report.md" --always-approve
```

### 大批量 / 多主题并行

> 下面是 **bash** 示例（macOS/Linux/WSL）。Windows PowerShell 语法不同（并行用 `ForEach-Object -Parallel`）；**跨平台最稳是用 node `child_process` 编排**，`grok` 命令主体一致。

**方式 A — 单任务 + subagents**（grok 自己拆解并行子任务，最多 8 个）：

```bash
grok -p "把下列 8 个主题各自作为独立子任务并行调研，每个产出一节带引用的小结，汇总到 survey.md：主题1…主题8" --always-approve
```

> subagents（`task` 工具）**默认启用**，用 `--no-subagents` 可关闭。子代理并行上限为 8。

**方式 B — shell 编排多个独立 session**（可控、可断点续跑）：

```bash
topics=("电动车电池" "固态电池" "钠离子电池")
for t in "${topics[@]}"; do
  grok -p "调研「$t」最新进展，输出带引用的 ${t}.md" -s "research-${t}" --always-approve &
done
wait
```

每个子任务用 `-s <name>` 命名独立 session，互不干扰；`&` + `wait` 并行。

**方式 C — 原子搜索编排**（有 `XAI_API_KEY` 时，最省、最结构化）：

```bash
while read -r q; do
  node scripts/grok-search.mjs "$q" --format json >> results.jsonl
done < queries.txt
```

### 落盘与引用

- 让 grok 把结果写成 Markdown/JSON 文件，而不是只打印——便于后续合并。
- 明确要求"每条结论附引用链接"，grok headless 的 `web_search` 会带来源。
- 需要机器可读引用时用 `grok-search.mjs`（`citations` 数组）。

---

## 选型速查

- **要 JSON + 精确过滤 + 引用数组** → `grok-search.mjs`（配 key）
- **要免费、要推理综合、要产报告** → grok headless
- **要规模化并行** → `--subagents` 或 shell 编排多 session
