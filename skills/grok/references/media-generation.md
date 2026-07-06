# 媒体生成：图片与视频（grok 登录态，零 API 费用）

## 机制（已实测确认）

grok build 登录后，会在 agent 会话中**动态注入**两个内置媒体工具（未登录 / 静态文档里看不到它们）：

| 工具 | 作用 | 参数 |
|---|---|---|
| `image_gen` | 文生图 | `prompt`、`aspect_ratio` |
| `image_to_video` | 图生视频 / 文生视频 | 源图 + 动作描述 + `duration` + `resolution_name` |

- TUI 里对应斜杠命令：`/imagine <描述>`、`/imagine-video <描述>`。
- 产物先写入 `~/.grok/sessions/<encoded-cwd>/<id>/`（图片在会话根、视频在 `videos/`），agent 再 `cp` 到工作目录。
- 走登录态订阅额度，**不消耗 `XAI_API_KEY`、不产生 API 费用**。

`grok-media.mjs` 把「构造严格 prompt → `grok -p … --always-approve` → 校验文件落盘 → 返回 JSON」全部封装好，你只管给 `--prompt` 和 `--out`。

## 生成图片

```bash
node scripts/grok-media.mjs image --prompt "赛博朋克城市夜景，霓虹倒影" --out city.jpg --aspect-ratio 16:9
node scripts/grok-media.mjs image --prompt "极简产品图，一只蓝色马克杯" --out mug.jpg --count 3
```

- `--aspect-ratio`：`1:1`(1024×1024) · `16:9`(1280×720) · `9:16` · `2:3` · `3:2` · `4:3` · `3:4`（默认 `1:1`）
- `--count 1..10`：多图存为 `city-1.jpg`、`city-2.jpg`…
- 返回：`{ok, files:[{file,bytes}], primary, params, via:"grok-cli-session", elapsed_ms}`
- 实测约 **30–70 秒/张**

## 生成视频

**图生视频（推荐，可控性最好）**——先有一张图，再动画化：

```bash
node scripts/grok-media.mjs video --prompt "镜头缓慢推进，霓虹闪烁" --image city.jpg --out city.mp4 --duration 6 --resolution 720p
```

**文生视频**——grok 自动规划分镜 → `image_gen` 生成源图 → `image_to_video` 动画化：

```bash
node scripts/grok-media.mjs video --prompt "一只猫在爵士酒吧弹钢琴" --out cat.mp4 --duration 6
```

- `--duration 1..15`（秒）
- `--resolution 480p|720p|1080p`（`1080p` 仅 image-to-video 支持）
- 输出：**H.264 + AAC 音轨，24fps**，画面比例跟随源图 / 请求
- 实测**数分钟/段**——长任务建议放后台（`grok -p` 本身或 shell `&`）

## 批量工作流（playbook 模式）

对「25 张分镜图 + 6 段视频 + 拼接成 1 分钟片」这类复杂任务，**不要逐条脚本调用**——把任务写成一个 Markdown playbook，交给 grok 一次性自主执行（它会自己排期、命名、组织目录、调 ffmpeg）：

```bash
# plan.md 里写清楚：目标、每个分镜的 image_gen prompt、每段 image_to_video 的动作、拼接与水印步骤、落盘命名规范
grok -p "Read plan.md completely, treat it as the single source of truth, and execute it end to end." --always-approve
```

这正是社区「时装展示视频」实操验证过的模式。

## 直接 prompt 驱动（不写脚本）

一次性 / 交互场景，可直接下指令：

```bash
grok -p '用你的 image_gen 工具生成"雪山日出"，保存为 sunrise.jpg 到当前目录' --always-approve
```

脚本 vs 直接 prompt：**要可复用 / 要结构化 JSON 结果 → 用 `grok-media.mjs`；一次性探索 → 直接 prompt。**

## 图片编辑 / 二次生成

- 会话内可让 grok 以参考图为基础再生成 / 局部调整（`image_gen` 支持参考图输入）。
- 需要程序化图像编辑 API：`POST https://api.x.ai/v1/images/edits`（`grok-imagine-image-quality`，**需 `XAI_API_KEY`、付费**，最多 3 张源图）——作为可选回退，见 [xai-search-capabilities.md](xai-search-capabilities.md) 同源的 API 说明。
- 纯像素后处理（裁剪 / 透明 / 格式转换）用 ffmpeg 或 ImageMagick，见 [post-processing.md](post-processing.md)。

## 坑与提示

- **视频自带 AAC 音轨**——后续 concat / 抠像时注意音轨处理。
- **命名兜底**：`grok-media.mjs` 用「生成前后目录 diff」发现新文件，即使 grok 命名有偏差也能捕获产物。
- **绿幕**：在 `--prompt` 里明确 `solid chroma-key green (#00FF00) background, evenly lit`，再用 [post-processing.md](post-processing.md) 抠像。
- **额度**：媒体生成受订阅等级限制（X Premium+ 额度更高）；额度耗尽时工具会报错，脚本返回 `media_tool_unavailable`。
- **失败排查**：加 `--debug` 查看 grok stderr 与退出码；`--dry-run` 只打印将要发送的 prompt。
