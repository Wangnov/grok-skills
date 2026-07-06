#!/usr/bin/env node
// preflight.mjs — Report the REAL environment so the agent can decide what to do.
// Cross-platform (macOS / Linux / Windows). It does NOT hard-fail on missing tools;
// it reports current state + per-platform install hints, and the agent acts on it.
//
// Usage:
//   node preflight.mjs           # human-readable
//   node preflight.mjs --json    # machine-readable
//
// Philosophy: probe reality first. If something is missing, install it for THIS platform
// (see .suggestions), then proceed — don't work around the need.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const JSON_OUT = process.argv.includes("--json");
const PLAT = process.platform; // 'darwin' | 'linux' | 'win32'
const WIN = PLAT === "win32";

function findInPath(bin) {
  const exts = WIN ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = path.join(dir, bin + ext);
      try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* keep looking */ }
    }
  }
  return null;
}

function tryExec(bin, args) {
  try {
    return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 8000 });
  } catch { return null; }
}

// --- grok ---
const grokBin = findInPath("grok") || (() => {
  const p = path.join(os.homedir(), ".grok", "bin", WIN ? "grok.exe" : "grok");
  return fs.existsSync(p) ? p : null;
})();
const grokVersion = grokBin ? (tryExec(grokBin, ["--version"]) || "").trim().split("\n")[0] : "";

// login: auth.json holds a refresh_token after `grok login`; `grok logout` clears it. Cross-platform via homedir.
let loggedIn = false;
const authPath = path.join(os.homedir(), ".grok", "auth.json");
try {
  const d = JSON.parse(fs.readFileSync(authPath, "utf8"));
  loggedIn = Object.values(d).some((v) => v && typeof v === "object" && v.refresh_token);
} catch { /* not logged in */ }

// --- ffmpeg (+ which filters/encoders this build actually has) ---
const ffmpegBin = findInPath("ffmpeg");
const ffprobeBin = findInPath("ffprobe");
const filtersOut = ffmpegBin ? (tryExec(ffmpegBin, ["-hide_banner", "-filters"]) || "") : "";
const encodersOut = ffmpegBin ? (tryExec(ffmpegBin, ["-hide_banner", "-encoders"]) || "") : "";
const has = (out, name) => new RegExp("\\b" + name + "\\b").test(out);
const ff = {
  installed: !!ffmpegBin,
  ffprobe: !!ffprobeBin,
  filters: {
    chromakey: has(filtersOut, "chromakey"),
    despill: has(filtersOut, "despill"),
    overlay: has(filtersOut, "overlay"),
    drawtext: has(filtersOut, "drawtext"),   // needs freetype; not in every build
  },
  encoders: {
    libx264: has(encodersOut, "libx264"),
    "libvpx-vp9": has(encodersOut, "libvpx-vp9"), // VP9+alpha for transparent webm
    prores_ks: has(encodersOut, "prores_ks"),
    gif: has(encodersOut, "gif"),
  },
};

// --- node / api key ---
const nodeVersion = process.version;
let apiKey = !!process.env.XAI_API_KEY;
if (!apiKey) {
  for (const f of [".env.local", ".env"]) {
    try { if (/^XAI_API_KEY=.+/m.test(fs.readFileSync(path.join(process.cwd(), f), "utf8"))) { apiKey = true; break; } } catch { /* none */ }
  }
}

// --- install hints per platform ---
const INSTALL = {
  darwin: { ffmpeg: "brew install ffmpeg", ffmpegFull: "brew reinstall ffmpeg", grok: "curl -fsSL https://x.ai/cli/install.sh | bash" },
  linux: { ffmpeg: "sudo apt install ffmpeg  (or dnf/pacman)", ffmpegFull: "同上，发行版包通常已含 freetype", grok: "curl -fsSL https://x.ai/cli/install.sh | bash" },
  win32: { ffmpeg: "winget install Gyan.FFmpeg  (or scoop/choco install ffmpeg)", ffmpegFull: "winget install Gyan.FFmpeg  (full build 含 freetype)", grok: "irm https://x.ai/cli/install.ps1 | iex   (或在 WSL2 里用 Linux 安装法)" },
}[PLAT] || { ffmpeg: "install ffmpeg", ffmpegFull: "install a full ffmpeg build", grok: "see https://x.ai/cli" };

const suggestions = [];
if (!grokBin) suggestions.push(`grok 未安装 → ${INSTALL.grok}`);
else if (!loggedIn) suggestions.push("grok 未登录 → 运行: grok login （交互式 OAuth，无法脚本代跑）");
if (!ff.installed) suggestions.push(`ffmpeg 未安装 → ${INSTALL.ffmpeg}`);
if (ff.installed && !ff.filters.drawtext) suggestions.push(`文字水印需 drawtext(freetype)，此 build 缺失 → 用图片 logo 水印，或换含 freetype 的 build：${INSTALL.ffmpegFull}`);
if (ff.installed && !ff.encoders["libvpx-vp9"]) suggestions.push(`透明 webm 需 libvpx-vp9，此 build 缺失 → 换含 vp9 的 build，或改输出 PNG 序列 / ProRes4444(mov)`);

const caps = {
  image_gen: loggedIn, video_gen: loggedIn, research: loggedIn,
  search: loggedIn || apiKey,
  post_processing: ff.installed,
};

const report = {
  ok: loggedIn, platform: PLAT,
  grok: { installed: !!grokBin, bin: grokBin, version: grokVersion, logged_in: loggedIn },
  ffmpeg: ff, node: nodeVersion, xai_api_key: apiKey,
  capabilities: caps, suggestions,
};

if (JSON_OUT) { process.stdout.write(JSON.stringify(report) + "\n"); process.exit(loggedIn ? 0 : 1); }

const yn = (b) => (b ? "✅" : "❌");
const dash = (b) => (b ? "✅" : "—");
console.log(`grok skill · 环境自检  (platform: ${PLAT})`);
console.log("────────────────────────────");
console.log(`  grok CLI      : ${yn(!!grokBin)} ${grokVersion}`);
console.log(`  登录态        : ${loggedIn ? "✅ 已登录（生图/生视频/调研，零 API 费）" : "❌ 未登录 → grok login"}`);
console.log(`  ffmpeg        : ${yn(ff.installed)}  filters[chromakey:${dash(ff.filters.chromakey)} despill:${dash(ff.filters.despill)} drawtext:${dash(ff.filters.drawtext)}] vp9:${dash(ff.encoders["libvpx-vp9"])}`);
console.log(`  node          : ✅ ${nodeVersion}`);
console.log(`  XAI_API_KEY   : ${apiKey ? "✅ 可用（搜索/媒体 API 回退）" : "— 未设置（可选）"}`);
console.log("────────────────────────────");
console.log(`  能力: 生图=${caps.image_gen} 生视频=${caps.video_gen} 调研=${caps.research} 搜索=${caps.search} 后处理=${caps.post_processing}`);
if (suggestions.length) { console.log("\n  建议（按当前平台处理）:"); for (const s of suggestions) console.log(`   • ${s}`); }
process.exit(loggedIn ? 0 : 1);
