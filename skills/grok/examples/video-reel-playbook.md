# Playbook：批量短片制作（分镜 → 图 → 视频 → 成片）

> **用法**：按需改写下面的分镜表与参数，然后交给 grok 一次性自主执行：
>
> ```bash
> grok -p "Read video-reel-playbook.md completely, treat it as the single source of truth, and execute it end to end." --always-approve
> ```
>
> 这是「playbook 模式」——复杂的多素材任务交给 grok 自己排期、命名、组织目录、调 ffmpeg，比逐条脚本调用更省心。已被社区实操验证（时装展示视频）。

## 目标

制作一支约 30 秒的产品短片，由 5 个分镜拼接而成，带 logo 水印。

## 全局约定

- 工作目录：`./reel_output/`
- 命名：分镜图 `shot_01.jpg`…，分镜视频 `shot_01.mp4`…，成片 `reel_final.mp4`
- 图片：`aspect_ratio 16:9`；视频：每段 `6s`、`720p`
- 每一步产出后 `ls -la` 确认，再进行下一步

## 分镜表（改这里）

| # | image_gen prompt（画面） | image_to_video 动作（运镜/动态） |
|---|---|---|
| 1 | 产品特写，深色背景，戏剧打光 | 缓慢环绕，光影流动 |
| 2 | 产品在使用场景中，明亮 | 轻微推进，景深变化 |
| 3 | 细节微距，材质纹理 | 极慢平移 |
| 4 | 产品与人的互动，生活化 | 自然手部动作 |
| 5 | 品牌标志定格，简洁背景 | 轻微缩放收尾 |

## 执行步骤（grok 自主完成）

1. `mkdir -p reel_output`（所有产物落在此目录）。
2. 逐个分镜：先用 **image_gen**（16:9）生成 `shot_NN.jpg`，再用 **image_to_video**（6s、720p）基于该图生成 `shot_NN.mp4`。
3. 生成 `file_list.txt`，用 ffmpeg 拼接所有 `shot_*.mp4`（按序）为 `reel_raw.mp4`：
   `ffmpeg -f concat -safe 0 -i file_list.txt -c copy reel_raw.mp4`
4. 若提供 `logo.png`，叠加到右下角（overlay）得到 `reel_final.mp4`；否则 `reel_final.mp4 = reel_raw.mp4`。
5. 报告每个产物的路径与体积。

## 交付物

- `reel_output/reel_final.mp4`（最终成片）
- `reel_output/shot_01..05.{jpg,mp4}`（分镜源文件，便于返工重制单个分镜）

---

### 变体提示

- **绿幕合成短片**：把每个分镜的 image_gen prompt 加上 `solid chroma-key green (#00FF00) background`，生成后照 [post-processing.md](../references/post-processing.md) 用 ffmpeg `chromakey` 换背景，再拼接。
- **竖屏（手机/短视频）**：图片 `aspect_ratio 9:16`，视频保持 `720p`（竖版）。
- **控制成本/额度**：先只做第 1 个分镜验证风格，满意后再批量生成其余。
