/**
 * Prepare (and optionally upload) the WhatsApp offer-campaign video header.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * The two marketing offer templates (yearly_offer_past_subscribers /
 * first_offer_never_subscribed) carry a VIDEO header. templateResolver.ts reads
 * that header from the WA_FIRST90_HEADER_ID media ID (preferred) or an HTTPS
 * link fallback — but nothing in the app produces that media ID; it was a manual
 * one-off upload.
 *
 * The file that was uploaded played on laptops but failed on Android with
 * "This video isn't available because something is wrong with the video file."
 * Root cause: the MP4 was NOT "Fast Start" — its `moov` atom (the index a player
 * needs before it can render frame one) sat at the END of the file. Desktop
 * WhatsApp downloads the whole file and finds it; Android streams progressively,
 * never finds the index, and gives up. The codecs themselves were already fine.
 *
 * ── What this does ──────────────────────────────────────────────────────────
 *   1. Inspects the input with ffprobe (codec / profile / pixel format / fps /
 *      audio codec) and scans the MP4 atom order for Fast Start.
 *   2. Decides the minimal transform:
 *        • already compatible            → use the file as-is
 *        • codecs OK, only Fast Start    → LOSSLESS remux (-c copy +faststart):
 *          preserves resolution, aspect ratio, visual quality and audio exactly
 *        • a codec/pixfmt/fps is wrong   → full H.264 / yuv420p / AAC re-encode
 *          (faststart), preserving aspect ratio
 *   3. Re-verifies the output with ffprobe (compatible codecs AND moov-first).
 *   4. With --upload: uploads the VERIFIED output to the WhatsApp Cloud API
 *      /media endpoint and prints the media ID to store in WA_FIRST90_HEADER_ID.
 *
 * It does NOT touch any template or messaging logic — it only produces a
 * compatible file + media ID for the existing resolver to consume.
 *
 * ── Usage ───────────────────────────────────────────────────────────────────
 *   npx tsx scripts/wa-prepare-offer-video.ts <input.mp4> [output.mp4] [--upload]
 *
 * Examples:
 *   # inspect + convert + verify only (no external calls):
 *   npx tsx scripts/wa-prepare-offer-video.ts /Users/sai/Downloads/first90.mp4
 *
 *   # convert, verify, then upload and print the media ID:
 *   npx tsx scripts/wa-prepare-offer-video.ts /Users/sai/Downloads/first90.mp4 --upload
 *
 * Upload needs WA_ACCESS_TOKEN + WA_PHONE_NUMBER_ID (loaded from .env.local /
 * .env). Uploading publishes the video to Meta's media store, so it is gated
 * behind an explicit --upload flag.
 */

import { spawn } from "child_process";
import { readFile, stat } from "fs/promises";
import { basename, dirname, extname, join } from "path";
import { config as loadEnv } from "dotenv";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

// Local manual script: .env.local carries the full dev WhatsApp config; .env is
// the fallback. dotenv never overrides an already-set var, so load .local first.
loadEnv({ path: join(process.cwd(), ".env.local") });
loadEnv({ path: join(process.cwd(), ".env") });

const GRAPH_API_VERSION = "v20.0";

// Compatibility targets. H.264 (AVC) video, AAC audio, yuv420p pixels, ≤30 fps,
// and a moov atom at the front (Fast Start) — the set WhatsApp plays on every
// device, Android included.
const MAX_FPS = 30;
const COMPATIBLE_VIDEO_CODEC = "h264";
const COMPATIBLE_AUDIO_CODEC = "aac";
const COMPATIBLE_PIX_FMT = "yuv420p";

const ffprobeBin = ffprobeStatic.path;

interface ProbeResult {
  videoCodec: string;
  profile: string;
  pixFmt: string;
  fps: number;
  width: number;
  height: number;
  audioCodec: string | null;
  fastStart: boolean;
}

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args);
    let stderr = "";
    proc.stderr.on("data", (c) => {
      stderr += c.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    proc.on("error", reject);
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${bin} exited ${code}: ${stderr.slice(-1500)}`)),
    );
  });
}

function runCapture(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args);
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (c) => (stdout += c.toString()));
    proc.stderr.on("data", (c) => {
      stderr += c.toString();
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });
    proc.on("error", reject);
    proc.on("close", (code) =>
      code === 0 ? resolve(stdout) : reject(new Error(`${bin} exited ${code}: ${stderr.slice(-1500)}`)),
    );
  });
}

/** Parse "30/1" or "30000/1001" rational frame-rate strings into fps. */
function parseFps(raw: string): number {
  if (!raw || raw === "0/0") return 0;
  const [num, den] = raw.split("/").map(Number);
  if (!den) return num || 0;
  return num / den;
}

/**
 * True when the MP4's `moov` atom precedes its `mdat` atom — i.e. the file is
 * Fast Start. ffprobe does not report this, so scan the top-level atoms
 * directly: walk the box list at the file root recording the first offset of
 * each of `moov` and `mdat`.
 */
async function hasFastStart(path: string): Promise<boolean> {
  const buf = await readFile(path);
  let offset = 0;
  let moovAt = -1;
  let mdatAt = -1;
  while (offset + 8 <= buf.length) {
    let size = buf.readUInt32BE(offset);
    const type = buf.toString("latin1", offset + 4, offset + 8);
    let headerLen = 8;
    if (size === 1) {
      // 64-bit largesize follows the type field.
      if (offset + 16 > buf.length) break;
      size = Number(buf.readBigUInt64BE(offset + 8));
      headerLen = 16;
    } else if (size === 0) {
      // Box extends to EOF — it is the last box; nothing after it matters.
      size = buf.length - offset;
    }
    if (type === "moov" && moovAt < 0) moovAt = offset;
    if (type === "mdat" && mdatAt < 0) mdatAt = offset;
    if (moovAt >= 0 && mdatAt >= 0) break;
    if (size < headerLen) break; // malformed — stop scanning
    offset += size;
  }
  if (moovAt < 0) return false; // no index at all → treat as not-faststart
  if (mdatAt < 0) return true; // no media box seen before moov
  return moovAt < mdatAt;
}

async function probe(path: string): Promise<ProbeResult> {
  const json = await runCapture(ffprobeBin, [
    "-v", "error",
    "-print_format", "json",
    "-show_streams",
    path,
  ]);
  const parsed = JSON.parse(json) as {
    streams: Array<Record<string, unknown>>;
  };
  const video = parsed.streams.find((s) => s.codec_type === "video");
  const audio = parsed.streams.find((s) => s.codec_type === "audio");
  if (!video) throw new Error("No video stream found in input.");

  return {
    videoCodec: String(video.codec_name ?? ""),
    profile: String(video.profile ?? ""),
    pixFmt: String(video.pix_fmt ?? ""),
    fps: parseFps(String(video.avg_frame_rate ?? video.r_frame_rate ?? "0/0")),
    width: Number(video.width ?? 0),
    height: Number(video.height ?? 0),
    audioCodec: audio ? String(audio.codec_name ?? "") : null,
    fastStart: await hasFastStart(path),
  };
}

interface Compatibility {
  ok: boolean;
  needsReencode: boolean;
  needsFastStart: boolean;
  reasons: string[];
}

function assess(p: ProbeResult): Compatibility {
  const reasons: string[] = [];
  let needsReencode = false;

  if (p.videoCodec !== COMPATIBLE_VIDEO_CODEC) {
    reasons.push(`video codec is "${p.videoCodec}", need ${COMPATIBLE_VIDEO_CODEC} (AVC)`);
    needsReencode = true;
  }
  if (p.pixFmt !== COMPATIBLE_PIX_FMT) {
    reasons.push(`pixel format is "${p.pixFmt}", need ${COMPATIBLE_PIX_FMT}`);
    needsReencode = true;
  }
  if (p.fps > MAX_FPS + 0.5) {
    reasons.push(`frame rate is ${p.fps.toFixed(2)} fps, cap at ${MAX_FPS}`);
    needsReencode = true;
  }
  if (p.audioCodec && p.audioCodec !== COMPATIBLE_AUDIO_CODEC) {
    reasons.push(`audio codec is "${p.audioCodec}", need ${COMPATIBLE_AUDIO_CODEC}`);
    needsReencode = true;
  }

  const needsFastStart = !p.fastStart;
  if (needsFastStart) reasons.push("MP4 is not Fast Start (moov atom is not at the front)");

  return { ok: !needsReencode && !needsFastStart, needsReencode, needsFastStart, reasons };
}

function logProbe(label: string, p: ProbeResult): void {
  console.log(`  ${label}`);
  console.log(`    video : ${p.videoCodec} (${p.profile || "?"}) ${p.width}x${p.height} ${p.fps.toFixed(2)}fps ${p.pixFmt}`);
  console.log(`    audio : ${p.audioCodec ?? "(none)"}`);
  console.log(`    faststart (moov first) : ${p.fastStart ? "yes" : "NO"}`);
}

async function uploadToWhatsApp(path: string): Promise<string> {
  const accessToken = process.env.WA_ACCESS_TOKEN;
  const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
  if (!accessToken) throw new Error("WA_ACCESS_TOKEN is not set (needed for --upload).");
  if (!phoneNumberId) throw new Error("WA_PHONE_NUMBER_ID is not set (needed for --upload).");

  const bytes = await readFile(path);
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "video/mp4");
  form.append("file", new Blob([bytes], { type: "video/mp4" }), basename(path));

  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/media`,
    { method: "POST", headers: { Authorization: `Bearer ${accessToken}` }, body: form },
  );
  const raw = await res.text();
  if (!res.ok) throw new Error(`WhatsApp media upload failed (${res.status}): ${raw.slice(0, 300)}`);
  const data = JSON.parse(raw) as { id: string };
  if (!data.id) throw new Error(`Upload returned no media id: ${raw.slice(0, 300)}`);
  return data.id;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const doUpload = args.includes("--upload");
  const positional = args.filter((a) => !a.startsWith("--"));
  const input = positional[0];
  if (!input) {
    console.error("Usage: npx tsx scripts/wa-prepare-offer-video.ts <input.mp4> [output.mp4] [--upload]");
    process.exit(1);
  }
  const output =
    positional[1] ?? join(dirname(input), `${basename(input, extname(input))}.wa.mp4`);

  if (!ffmpegPath) throw new Error("ffmpeg-static resolved no binary.");
  await stat(input); // throws a clear error if the input path is wrong

  console.log(`\n▶ Inspecting ${input}`);
  const before = await probe(input);
  logProbe("input:", before);

  const verdict = assess(before);
  let finalFile: string;

  if (verdict.ok) {
    console.log("\n✓ Input is already WhatsApp-compatible (compatible codecs + Fast Start). No conversion needed.");
    finalFile = input;
  } else {
    console.log("\n✗ Input is NOT universally compatible:");
    for (const r of verdict.reasons) console.log(`    • ${r}`);

    if (verdict.needsReencode) {
      // Codecs/pixfmt/fps are wrong → full re-encode. Preserve aspect ratio
      // (no scaling), force even dimensions (libx264 rejects odd ones), cap fps,
      // keep audio as AAC, and write the index up front.
      console.log("\n→ Re-encoding to H.264 / yuv420p / AAC with Fast Start (preserving aspect ratio)…");
      await run(ffmpegPath, [
        "-i", input,
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:v", "libx264",
        "-profile:v", "high",
        "-pix_fmt", COMPATIBLE_PIX_FMT,
        "-preset", "slow",
        "-crf", "20", // visually near-transparent for a short promo clip
        "-r", String(MAX_FPS),
        "-c:a", "aac",
        "-b:a", "128k",
        "-movflags", "+faststart",
        "-y", output,
      ]);
    } else {
      // Only Fast Start is missing → lossless stream copy that just moves the
      // moov atom to the front. No quality/audio/aspect change whatsoever.
      console.log("\n→ Remuxing (lossless stream copy) to move the moov atom to the front…");
      await run(ffmpegPath, [
        "-i", input,
        "-c", "copy",
        "-movflags", "+faststart",
        "-y", output,
      ]);
    }
    finalFile = output;
  }

  // ── Verify the file we are about to use (requirement: verify with ffprobe) ──
  console.log(`\n▶ Verifying ${finalFile}`);
  const after = await probe(finalFile);
  logProbe("output:", after);
  const check = assess(after);
  if (!check.ok) {
    console.error("\n✗ VERIFICATION FAILED — output is still not compatible:");
    for (const r of check.reasons) console.error(`    • ${r}`);
    process.exit(1);
  }
  const sizeMb = ((await stat(finalFile)).size / 1024 / 1024).toFixed(2);
  console.log(`\n✓ Verified compatible: H.264 ${after.width}x${after.height} ${after.fps.toFixed(2)}fps ${after.pixFmt}, ` +
    `${after.audioCodec ?? "no"} audio, Fast Start. (${sizeMb} MB)`);

  if (!doUpload) {
    console.log("\nℹ Not uploaded (pass --upload to upload to the WhatsApp Cloud API).");
    console.log(`  Compatible file ready at: ${finalFile}`);
    return;
  }

  console.log("\n▶ Uploading the verified file to the WhatsApp Cloud API /media endpoint…");
  const mediaId = await uploadToWhatsApp(finalFile);
  console.log(`\n✓ Uploaded. media id = ${mediaId}`);
  console.log("\n  Set this as the campaign video header so Android recipients get the fixed file:");
  console.log(`    WA_FIRST90_HEADER_ID=${mediaId}`);
  console.log("  (local .env.local, and the Cloud Function secret for production — see wa-dispatch.ts).");
  console.log("  Media IDs expire after ~30 days unused; re-run this script to refresh.");
}

main().catch((err) => {
  console.error("\n✗ Failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
