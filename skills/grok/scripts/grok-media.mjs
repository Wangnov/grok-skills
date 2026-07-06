#!/usr/bin/env node
// grok-media.mjs — Drive grok build's built-in media tools (image_gen / image_to_video)
// through the logged-in session (no xAI API key / no per-image API cost).
//
// It shells out to `grok -p "<prompt>" --always-approve` in the OUTPUT directory,
// asks the agent to call the appropriate built-in media tool and save the result
// under a known filename, then verifies the file actually landed on disk.
//
// JSON-first output (agent-friendly), same contract style as grok-search.mjs.
//
// Usage:
//   node grok-media.mjs image  --prompt "a red apple on white" --out apple.jpg [--aspect-ratio 1:1] [--count 1]
//   node grok-media.mjs video  --prompt "the apple slowly rotating" --image apple.jpg --out apple.mp4 [--duration 6] [--resolution 720p]
//   node grok-media.mjs video  --prompt "a cat playing piano in a jazz club" --out cat.mp4 [--duration 6] [--resolution 720p]   (text->video)
//
// Exit code 0 on success, non-zero on failure. Errors are emitted as JSON unless --format text.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const MEDIA_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".mp4", ".mov", ".webm", ".m4v"]);
const DEFAULTS = {
  image: { aspectRatio: "1:1", count: 1, timeoutMs: 240_000 },
  video: { duration: 6, resolution: "720p", timeoutMs: 900_000 },
};

class CliError extends Error {
  constructor(code, message, exitCode = 1) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}

function usage() {
  return [
    "Usage:",
    '  grok-media.mjs image --prompt "<desc>" --out <file.jpg> [--aspect-ratio 1:1|2:3|16:9|9:16|...] [--count N]',
    '  grok-media.mjs video --prompt "<motion>" --image <source.jpg> --out <file.mp4> [--duration N] [--resolution 480p|720p|1080p]',
    '  grok-media.mjs video --prompt "<scene>" --out <file.mp4>            (text-to-video: plans a shot, image_gen, then image_to_video)',
    "",
    "Common flags: [--model <id>] [--timeout <sec>] [--format json|text] [--debug] [--dry-run]",
  ].join("\n");
}

function resolveGrokBin() {
  const win = process.platform === "win32";
  const exts = win ? ["", ".exe", ".cmd", ".bat"] : [""];
  // 1) look up grok on PATH (cross-platform)
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = path.join(dir, "grok" + ext);
      try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* keep looking */ }
    }
  }
  // 2) fall back to the bundled install location
  const bundled = path.join(os.homedir(), ".grok", "bin", win ? "grok.exe" : "grok");
  if (fs.existsSync(bundled)) return bundled;
  return "grok"; // last resort: rely on PATH resolution by the OS
}

function parseArgs(argv) {
  if (argv.length === 0) throw new CliError("missing_type", usage());
  const type = argv[0];
  if (!["image", "video"].includes(type)) {
    throw new CliError("invalid_type", `first argument must be 'image' or 'video'\n${usage()}`);
  }

  const opts = {
    type,
    prompt: "",
    out: "",
    image: "",
    aspectRatio: DEFAULTS.image.aspectRatio,
    count: DEFAULTS.image.count,
    duration: DEFAULTS.video.duration,
    resolution: DEFAULTS.video.resolution,
    model: "",
    timeoutMs: type === "image" ? DEFAULTS.image.timeoutMs : DEFAULTS.video.timeoutMs,
    format: "json",
    debug: false,
    dryRun: false,
  };

  const need = (i, name) => {
    const v = argv[i + 1];
    if (v === undefined) throw new CliError("missing_value", `${name} requires a value`);
    return v;
  };

  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case "--prompt": opts.prompt = need(i, a); i += 1; break;
      case "--out": opts.out = need(i, a); i += 1; break;
      case "--image": case "--source": opts.image = need(i, a); i += 1; break;
      case "--aspect-ratio": case "--ar": opts.aspectRatio = need(i, a); i += 1; break;
      case "--count": case "-n": opts.count = Math.max(1, Math.min(10, Number(need(i, a)) || 1)); i += 1; break;
      case "--duration": opts.duration = Math.max(1, Math.min(15, Number(need(i, a)) || 6)); i += 1; break;
      case "--resolution": case "--res": opts.resolution = need(i, a); i += 1; break;
      case "--model": case "-m": opts.model = need(i, a); i += 1; break;
      case "--timeout": opts.timeoutMs = Math.max(10, Number(need(i, a)) || 0) * 1000; i += 1; break;
      case "--format": {
        const v = need(i, a);
        if (!["json", "text"].includes(v)) throw new CliError("invalid_format", "format must be json or text");
        opts.format = v; i += 1; break;
      }
      case "--debug": opts.debug = true; break;
      case "--dry-run": opts.dryRun = true; break;
      case "-h": case "--help": throw new CliError("help", usage(), 0);
      default:
        if (a.startsWith("-")) throw new CliError("unknown_flag", `unknown flag: ${a}`);
        // bare word → append to prompt for convenience
        opts.prompt = opts.prompt ? `${opts.prompt} ${a}` : a;
    }
  }

  if (!opts.prompt.trim()) throw new CliError("missing_prompt", "--prompt is required");
  if (!opts.out.trim()) throw new CliError("missing_out", "--out is required");
  return opts;
}

// Build the natural-language instruction that reliably triggers grok's built-in media tool
// and lands the file at a known path in the working directory.
function buildPrompt(opts, basename) {
  const stem = basename.replace(/\.[^.]+$/, "");
  const ext = path.extname(basename) || (opts.type === "image" ? ".jpg" : ".mp4");

  if (opts.type === "image") {
    const multi = opts.count > 1
      ? `Generate ${opts.count} variations and save them as ${stem}-1${ext}, ${stem}-2${ext}, … in the current working directory.`
      : `Save the generated image as "${basename}" in the current working directory (overwrite if it already exists).`;
    return [
      "You are a media generation runner. Do ONLY the following and nothing else.",
      "Use your built-in image_gen tool to generate an image.",
      `image_gen prompt: ${JSON.stringify(opts.prompt)}`,
      `aspect_ratio: "${opts.aspectRatio}"`,
      multi,
      "After saving, run a shell `ls -la` on the saved file(s) to confirm they exist.",
      "Do not read, re-display, describe, or open the media. Do not create extra files.",
      "If you do not have an image generation tool, reply with exactly: MEDIA_ERROR: no image_gen tool",
    ].join("\n");
  }

  // video
  const source = opts.image
    ? `Animate the existing image file "${opts.image}" (already in the current working directory) using your built-in image_to_video tool.`
    : "Create a video from text: first plan a single shot, use image_gen to make a source image, then animate it with your built-in image_to_video tool.";
  return [
    "You are a media generation runner. Do ONLY the following and nothing else.",
    source,
    `Motion / scene description: ${JSON.stringify(opts.prompt)}`,
    `duration: ${opts.duration} seconds`,
    `resolution: "${opts.resolution}"`,
    `Save the resulting video as "${basename}" in the current working directory (overwrite if it already exists).`,
    "After saving, run a shell `ls -la` on the saved file to confirm it exists.",
    "Do not read, re-display, or describe the video. Do not create extra files besides any intermediate source image.",
    "If you do not have a video generation tool, reply with exactly: MEDIA_ERROR: no image_to_video tool",
  ].join("\n");
}

function snapshotMedia(dir) {
  const map = new Map();
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch { return map; }
  for (const name of entries) {
    if (!MEDIA_EXTS.has(path.extname(name).toLowerCase())) continue;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (st.isFile()) map.set(name, { size: st.size, mtimeMs: st.mtimeMs });
    } catch { /* ignore */ }
  }
  return map;
}

function diffNewMedia(before, after, dir) {
  const created = [];
  for (const [name, meta] of after) {
    const prev = before.get(name);
    if (!prev || prev.size !== meta.size || prev.mtimeMs !== meta.mtimeMs) {
      created.push({ file: path.join(dir, name), bytes: meta.size });
    }
  }
  created.sort((a, b) => b.bytes - a.bytes);
  return created;
}

function runGrok(grokBin, promptText, { cwd, model, timeoutMs, debug }) {
  return new Promise((resolve) => {
    const args = ["-p", promptText, "--always-approve", "--output-format", "json"];
    if (model) args.push("-m", model);
    if (debug) process.stderr.write(`DEBUG spawn ${grokBin} in ${cwd}\n`);

    const child = spawn(grokBin, args, { cwd, env: process.env });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref?.();
    }, timeoutMs);

    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr, spawnError: err.message, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

function extractAgentText(stdout) {
  // grok --output-format json may emit one JSON object or JSONL. Grab the last textual result.
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim());
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const obj = JSON.parse(lines[i]);
      const t = obj.result ?? obj.text ?? obj.message ?? obj.output ?? "";
      if (typeof t === "string" && t.trim()) return t.trim();
    } catch { /* not json, ignore */ }
  }
  return stdout.trim();
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const grokBin = resolveGrokBin();
  const outAbs = path.resolve(opts.out);
  const outDir = path.dirname(outAbs);
  const basename = path.basename(outAbs);
  fs.mkdirSync(outDir, { recursive: true });

  const promptText = buildPrompt(opts, basename);

  if (opts.dryRun) {
    process.stdout.write(JSON.stringify({
      ok: true, dry_run: true, type: opts.type, grok_bin: grokBin, cwd: outDir,
      out: outAbs, prompt: promptText,
    }, null, 2) + "\n");
    return 0;
  }

  if (opts.type === "video" && opts.image) {
    const srcAbs = path.resolve(outDir, opts.image);
    if (!fs.existsSync(srcAbs)) {
      throw new CliError("source_not_found", `source image not found: ${opts.image} (looked in ${outDir})`);
    }
  }

  const before = snapshotMedia(outDir);
  const started = Date.now();
  const res = await runGrok(grokBin, promptText, {
    cwd: outDir, model: opts.model, timeoutMs: opts.timeoutMs, debug: opts.debug,
  });
  const elapsedMs = Date.now() - started;

  if (res.spawnError) {
    throw new CliError("grok_spawn_failed", `could not launch grok (${grokBin}): ${res.spawnError}`);
  }

  const agentText = extractAgentText(res.stdout);
  if (opts.debug) process.stderr.write(`DEBUG grok exit=${res.code} timedOut=${res.timedOut}\nSTDERR: ${res.stderr.slice(0, 2000)}\n`);

  const after = snapshotMedia(outDir);
  const created = diffNewMedia(before, after, outDir);
  const wantExts = opts.type === "image"
    ? [".jpg", ".jpeg", ".png", ".webp"]
    : [".mp4", ".mov", ".webm", ".m4v"];
  const matches = created.filter((c) => wantExts.includes(path.extname(c.file).toLowerCase()));

  if (matches.length === 0) {
    if (/MEDIA_ERROR:/i.test(agentText)) {
      const reason = (agentText.match(/MEDIA_ERROR:\s*(.*)/i) || [, "media tool unavailable"])[1];
      throw new CliError("media_tool_unavailable", reason.trim() || "media tool unavailable");
    }
    if (res.timedOut) throw new CliError("timeout", `grok timed out after ${Math.round(opts.timeoutMs / 1000)}s with no media produced`);
    throw new CliError("no_media_produced", `no ${opts.type} file was produced. agent said: ${agentText.slice(0, 400)}`);
  }

  const files = matches.map((m) => ({ file: m.file, bytes: m.bytes }));
  const result = {
    ok: true,
    schema_version: "1",
    type: opts.type,
    out_dir: outDir,
    files,
    primary: files[0].file,
    params: opts.type === "image"
      ? { prompt: opts.prompt, aspect_ratio: opts.aspectRatio, count: opts.count }
      : { prompt: opts.prompt, source_image: opts.image || null, duration: opts.duration, resolution: opts.resolution },
    via: "grok-cli-session",
    model: opts.model || "grok-build",
    elapsed_ms: elapsedMs,
  };

  if (opts.format === "text") {
    process.stdout.write(files.map((f) => f.file).join("\n") + "\n");
  } else {
    process.stdout.write(JSON.stringify(result) + "\n");
  }
  return 0;
}

function handleError(error, format) {
  if (error instanceof CliError) {
    if (error.code === "help") { process.stdout.write(error.message + "\n"); process.exit(0); }
    if (format === "text") process.stderr.write(error.message + "\n");
    else process.stdout.write(JSON.stringify({ ok: false, schema_version: "1", error: { code: error.code, message: error.message } }) + "\n");
    process.exit(error.exitCode);
  }
  throw error;
}

const fmt = process.argv.includes("--format") ? process.argv[process.argv.indexOf("--format") + 1] : "json";
main().then((c) => process.exit(c)).catch((e) => handleError(e, fmt));
