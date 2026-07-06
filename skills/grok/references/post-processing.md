# 后处理：绿幕抠像与 ffmpeg —— 环境自适应指南

> ⚠️ **这是"怎么做"的指导，不是要你照抄的死脚本。** 每次调用请按这个顺序：
> **① 探测真实环境 → ② 缺什么按当前平台装 → ③ 根据素材现场编写命令。**
> 下面的命令是**参考模板**，参数（尤其抠像的 similarity/blend）要按画面实际效果调。

## 0. 先探测，再动手

在写任何 ffmpeg 命令前，先看清现场（用当前 OS 合适的 shell / 或用 node 跨平台执行）：

```bash
ffmpeg -version                              # 有没有 ffmpeg？（Windows 可能是 ffmpeg.exe）
ffmpeg -hide_banner -filters   | grep -Ei 'chromakey|colorkey|despill|overlay|drawtext'
ffmpeg -hide_banner -encoders  | grep -Ei 'vp9|prores|libx264|gif'
```

**依据实际输出决定方案**——不同 ffmpeg build 的 filter/编码器不一样，不要假设。缺了就装（下表）或换等价方案。

## 依赖安装速查（该装啥装啥）

| 平台 | 装 / 修 ffmpeg | 文字水印需要的 freetype |
|---|---|---|
| **macOS** | `brew install ffmpeg` | brew 主 formula 默认含；若 `drawtext` 缺失：`brew reinstall ffmpeg` |
| **Debian/Ubuntu** | `sudo apt install ffmpeg` | 发行版包通常已含 |
| **Fedora/RHEL** | `sudo dnf install ffmpeg`（需 RPM Fusion） | 同上 |
| **Windows** | `winget install Gyan.FFmpeg` / `scoop install ffmpeg` / `choco install ffmpeg` | gyan.dev **full** build 含 freetype/fontconfig |

> 探测到缺某能力时的正确反应是**装或换 build**，而不是绕开需求。例：`drawtext` 缺 → 装含 freetype 的 build，或改用图片 logo 水印；`libvpx-vp9` 缺 → 装含 vp9 的 build，或改输出 PNG 序列 / ProRes 4444(mov)。

## 1. 绿幕 / Chroma Key 抠像

> 💎 **AI 素材要 alpha 的实战要点**：AI 视频不含 alpha 通道、只能事后抠。两条主路——**① 黑底 luma-as-alpha**（亮度当透明度）能保留半透明与发光、直接出真 alpha webm；**② 绿幕 chromakey** 边缘更锐。**走绿幕抠像时**，主体要**不透明、避开幕色、无外发光、锐利边缘**（半透明 + 全色谱是色键两大天敌）；只需深色背景则用黑底 + `mix-blend-mode:screen`（不抠、发光最保真）。
>
> **格式提示**：VP9 webm alpha 编码是好的、浏览器原生支持、比 webp 小。验证是否带 alpha 用 `mkvinfo x.webm | grep AlphaMode`（=1 即成功），别用 ffmpeg 自解码验证（overlay / alphaextract / ffprobe pix_fmt 会因原生 vp9 解码器不读 alpha 而误报无 alpha，trac #11165）；命令行要处理 alpha webm 时加 `-c:v libvpx-vp9`。animated WebP 仅作简单 `<img>` 场景备选。

**原理**：`chromakey=<颜色>:<similarity>:<blend>` 按与关键色的距离把背景变透明；`despill` 去主体边缘溢色。素材质量（均匀打光的纯绿、主体不含绿）决定上限。

**参考命令**（三选一，按需求）：

```bash
# ① 透明 webm（VP9+alpha）—— 浏览器首选、比 webp 小。注：ffprobe 报 yuv420p 是正常的（alpha 存 BlockAdditional）；验证用 mkvinfo，别用 ffmpeg overlay 自解码（#11165）
ffmpeg -i in.mp4 -vf "chromakey=0x00FF00:0.30:0.10,despill=type=green" \
  -c:v libvpx-vp9 -pix_fmt yuva420p -auto-alt-ref 0 -an out.webm

# ② PNG 序列（带 alpha）—— 进后期软件
ffmpeg -i in.mp4 -vf "chromakey=0x00FF00:0.30:0.10" -pix_fmt rgba frames/f_%04d.png

# ③ 合成到新背景（图片背景加 -loop 1；视频背景去掉）
ffmpeg -loop 1 -i bg.jpg -i in.mp4 \
  -filter_complex "[1:v]chromakey=0x00FF00:0.30:0.10[fg];[0:v][fg]overlay=shortest=1[v]" \
  -map "[v]" -shortest -pix_fmt yuv420p out.mp4
```

**现场调参**（看抠像结果再改，不要套死）：
- 画面**残留绿** → `similarity` 调高（0.30 → 0.40+）
- 边缘**生硬/锯齿** → `blend` 调高（0.10 → 0.20）
- 主体**边缘泛绿** → 加 `despill=type=green`
- **蓝幕** → 关键色用 `0x0000FF`

**让 grok 先产出好素材**：生成时在 prompt 里写 `solid chroma-key green (#00FF00) background, evenly lit, no green tint on subject`。

## 2. 拼接 / 水印 / GIF / 抽帧（参考命令）

```bash
# 拼接（同规格无损）——先写 list.txt，每行  file 'abs/path.mp4'
ffmpeg -f concat -safe 0 -i list.txt -c copy reel.mp4
# 规格不一致时改为重编码：-c:v libx264 -pix_fmt yuv420p -c:a aac（去掉 -c copy）

# 图片 logo 水印（overlay，无字体依赖，跨平台最稳）
ffmpeg -i in.mp4 -i logo.png -filter_complex "overlay=W-w-20:H-h-20" -c:a copy out.mp4

# 文字水印（需 drawtext/freetype；缺则先装含 freetype 的 build）
ffmpeg -i in.mp4 -vf "drawtext=text='@handle':x=w-tw-20:y=h-th-20:fontsize=24:fontcolor=white:box=1:boxcolor=black@0.5" -c:a copy out.mp4

# 视频转 GIF（palettegen/paletteuse 保色）
ffmpeg -i in.mp4 -vf "fps=12,scale=480:-1:flags=lanczos,palettegen" pal.png
ffmpeg -i in.mp4 -i pal.png -lavfi "fps=12,scale=480:-1:flags=lanczos[x];[x][1:v]paletteuse" out.gif

# 抽帧 / 裁剪 / 查规格
ffmpeg -ss 2 -i in.mp4 -frames:v 1 cover.png
ffmpeg -ss 1 -i in.mp4 -t 4 -c:v libx264 -pix_fmt yuv420p -c:a aac clip.mp4
ffprobe -v error -show_streams -show_format in.mp4
```

## 3. 跨平台执行建议

- **ffmpeg 命令主体是跨平台的**；差异在 **shell（bash / PowerShell / cmd）的引号转义**和**路径分隔符**。
- **复杂编排优先用 node 调用**（`child_process.spawn('ffmpeg', [...])`）——数组传参**免去 shell 转义**，Windows/macOS/Linux 一套代码通吃。这比写 `.sh` 或 `.ps1` 更稳。
- 校验文件大小等元信息也用 node（`fs.statSync`），不要用 `stat -f%z`(mac) / `stat -c%s`(linux) 这类**平台专有**命令。
- 先跑 `preflight.mjs` 看环境现状，再据此选方案。

## 音轨注意

grok 视频**带 AAC 音轨**：抠像透明输出（webm/png）通常丢音轨；`overlay` 合成时想保留主体音轨加 `-map 1:a?`；`concat -c copy` 默认保留（要求各段音频编码一致）；要静音加 `-an`。
