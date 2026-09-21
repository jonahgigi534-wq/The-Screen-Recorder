import { spawn } from "node:child_process";
import fs from "node:fs";
import type { RegionRect } from "../shared/types";

// ffmpeg-static resolves to the binary path; when packaged inside app.asar the
// real file lives in app.asar.unpacked (see asarUnpack in package.json).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ffmpegStatic: string = require("ffmpeg-static");

export function ffmpegPath(): string {
  return ffmpegStatic.replace("app.asar", "app.asar.unpacked");
}

interface RunResult {
  code: number;
  stderr: string;
}

function run(args: string[], { allowFailure = false } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), args, { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += d.toString();
      if (stderr.length > 64_000) stderr = stderr.slice(-32_000);
    });
    child.on("error", (err) => reject(new Error(`ffmpeg failed to start: ${err.message}`)));
    child.on("close", (code) => {
      if (code === 0 || allowFailure) resolve({ code: code ?? -1, stderr });
      else reject(new Error(`ffmpeg exited with code ${code}\n${stderr.slice(-1200)}`));
    });
  });
}

/** Parse "Duration: 00:01:23.45" out of ffmpeg stderr. */
function parseDurationMs(stderr: string): number | null {
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+)\.(\d+)/);
  if (!m) return null;
  const [, h, min, s, frac] = m;
  return (
    Number(h) * 3_600_000 +
    Number(min) * 60_000 +
    Number(s) * 1000 +
    Number(`0.${frac}`) * 1000
  );
}

export async function probeDurationMs(file: string): Promise<number | null> {
  const { stderr } = await run(["-hide_banner", "-i", file], { allowFailure: true });
  return parseDurationMs(stderr);
}

function evenize(n: number): number {
  return Math.max(2, 2 * Math.floor(n / 2));
}

export interface ConvertOpts {
  /** MediaRecorder mime type used for the source webm */
  mimeType: string;
  /** crop rect in physical pixels (region recordings) */
  crop?: RegionRect | null;
}

/**
 * Convert the recorded webm into an mp4. If the source video is already H.264
 * and no crop is needed, the video stream is copied (fast); otherwise re-encode.
 */
export async function convertToMp4(src: string, dest: string, opts: ConvertOpts): Promise<void> {
  const isH264 = /h264|avc1/i.test(opts.mimeType);
  const audioArgs = ["-c:a", "aac", "-b:a", "160k"];
  const common = ["-hide_banner", "-y", "-i", src];
  const tail = ["-movflags", "+faststart", dest];

  if (opts.crop) {
    const c = opts.crop;
    const vf = `crop=${evenize(c.width)}:${evenize(c.height)}:${Math.max(0, Math.round(c.x))}:${Math.max(0, Math.round(c.y))}`;
    await run([...common, "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", ...audioArgs, ...tail]);
    return;
  }
  if (isH264) {
    try {
      await run([...common, "-c:v", "copy", ...audioArgs, ...tail]);
      return;
    } catch {
      // fall through to full re-encode
    }
  }
  await run([...common, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", ...audioArgs, ...tail]);
}

/** Frame-accurate trim (re-encodes). start/end in ms. */
export async function trimMp4(src: string, dest: string, startMs: number, endMs: number): Promise<void> {
  const start = Math.max(0, startMs) / 1000;
  const dur = Math.max(0.1, (endMs - startMs) / 1000);
  await run([
    "-hide_banner", "-y",
    "-ss", start.toFixed(3),
    "-i", src,
    "-t", dur.toFixed(3),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "160k",
    "-movflags", "+faststart",
    dest,
  ]);
}

export async function makeThumbnail(src: string, dest: string, atMs: number): Promise<boolean> {
  try {
    await run([
      "-hide_banner", "-y",
      "-ss", (Math.max(0, atMs) / 1000).toFixed(2),
      "-i", src,
      "-frames:v", "1",
      "-vf", "scale=360:-2",
      "-q:v", "4",
      dest,
    ]);
    return fs.existsSync(dest);
  } catch {
    return false;
  }
}
