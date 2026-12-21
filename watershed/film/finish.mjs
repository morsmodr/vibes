import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shapes, studio } from "./studio.mjs";

function ff(...args) {
  return execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { encoding: "utf8", maxBuffer: 8e6 });
}

function cadence(master, shape, frames) {
  const { streams, packets } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
    "stream=codec_type,width,height:packet=pts_time", "-of", "json", master]));
  assert.equal(streams.length, 1);
  assert.equal(streams[0].width, shape.width * 2);
  assert.equal(streams[0].height, shape.height * 2);
  assert.equal(packets.length, frames);
  const pts = packets.map(p => Number(p.pts_time)).sort((a,b) => a-b);
  assert.ok(pts.every((p,i) => Math.abs(p - i/30) < .000001), "Expected an exact 30 fps master");
  const gaps = pts.slice(1).map((p,i) => (p - pts[i]) * 1000).sort((a,b) => a-b);
  return gaps[Math.ceil(.95 * gaps.length) - 1];
}

// Compare N+1 decoded frames with themselves shifted by one, including
// the first decoded frame of the second play. Use identical integer PTS.
function seam(file, frames, poster) {
  const graph = "[0:v]split[a][b];[a]trim=end_frame=" + frames + ",settb=1/30,setpts=N[x];" +
    "[b]trim=start_frame=1:end_frame=" + (frames+1) + ",settb=1/30,setpts=N[y];[x][y]ssim=stats_file=-";
  const result = ff("-stream_loop", "1", "-i", file, "-filter_complex", graph, "-f", "null", "-");
  const ssim = Array.from(result.matchAll(/All:([\d.]+)/g), m => Number(m[1]));
  assert.equal(ssim.length, frames);
  const wrap = ssim.pop();
  const cloud = ssim[frames - poster - 1];
  const p05 = ssim.sort((a,b) => a-b)[Math.floor(.05 * (ssim.length - 1))];
  return { wrap, cloud, p05 };
}

function score(file, master) {
  const result = ff("-i", file, "-i", master, "-lavfi",
    "[0:v]setpts=PTS-STARTPTS[d];[1:v]setpts=PTS-STARTPTS[r];[d][r]libvmaf=n_subsample=5:n_threads=8:log_fmt=json:log_path=/dev/stdout",
    "-f", "null", "-");
  return JSON.parse(result).pooled_metrics.vmaf.mean;
}

function encode(master, file, codec, tall, limit) {
  const args = codec === "av1" ? ["libsvtav1", "-preset", "4", "-g", "150"] :
    codec === "hevc" ? ["libx265", "-preset", "slow", "-tag:v", "hvc1", "-x265-params", "log-level=error"] :
    ["libx264", "-preset", "slow", "-vf", "scale=" + (tall ? 720 : 1600) + ":-2:flags=lanczos"];
  const initial = { av1: 36, hevc: 26, h264: 27 }[codec];
  for (let crf = initial; crf <= initial + 10; crf++) {
    ff("-i", master, "-an", "-c:v", ...args, "-crf", String(crf), "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", file);
    const bytes = statSync(file).size;
    console.log(file, { bytes, crf });
    if (!limit || bytes <= limit) return { bytes, crf };
  }
  throw Error("Shorten or reframe to meet size target: " + file);
}

async function playback(browser, file, { width, height }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  try {
    await page.route("http://localhost/movie.mp4", route => route.fulfill({ path: file, contentType: "video/mp4" }));
    await page.setContent('<video muted playsinline style="position:fixed;inset:0;width:100%;height:100%;object-fit:cover"></video>');
    return await page.evaluate(async () => {
      const video = document.querySelector("video");
      video.src = "http://localhost/movie.mp4";
      await video.play();
      const start = performance.now();
      while (video.currentTime < 8) {
        if (performance.now() - start > 15000 || video.error || video.ended) throw Error("Playback stalled");
        await new Promise(requestAnimationFrame);
      }
      video.pause();
      const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
      return { totalVideoFrames, droppedVideoFrames, seconds: video.currentTime };
    });
  } finally {
    await page.close();
  }
}

export async function finish(folder, scratch) {
  const report = {};
  const save = () => writeFileSync(join(scratch, "measurements.json"), JSON.stringify(report, null, 2));
  for (const shape of shapes) {
    const { name } = shape;
    const tall = shape.height > shape.width;
    const master = join(scratch, name + ".mp4");
    const out = join(folder, name);
    const { frames, fps, poster, load } = JSON.parse(readFileSync(join(scratch, name + ".json")));
    assert.ok(load < 8 && fps === 30 && frames >= 360 && frames <= 600);
    const data = report[name] = { frames, fps, load, p95ms: cadence(master, shape, frames) };
    ff("-i", master, "-frames:v", "1", "-q:v", "5", out + ".jpg");
    data.av1 = encode(master, out + ".av1.mp4", "av1", tall, tall ? 2500000 : 4500000);
    const samples = [0, 3, 4.2, 5.6, 7.8, 10.4].map(t => "eq(n\\," + Math.round(t*fps) + ")");
    ff("-i", out + ".av1.mp4", "-vf", "select=" + samples.join("+") + ",scale=" +
      (tall ? "360:-2,tile=3x2" : "640:-2,tile=2x3"), "-frames:v", "1", "-q:v", "2", out + "-contact.jpg");
    data.ssim = seam(out + ".av1.mp4", frames, poster);
    if (!tall) data.vmaf = score(out + ".av1.mp4", master);
    console.log(data);
    save();
    data.hevc = encode(master, out + ".hevc.mp4", "hevc", tall, tall ? 3500000 : 6500000);
    data.h264 = encode(master, out + ".mp4", "h264", tall);
    save();
  }
  await studio(async browser => {
    for (const shape of shapes) {
      for (const codec of ["av1", "hevc"]) {
        const file = join(folder, shape.name + "." + codec + ".mp4");
        report[shape.name][codec].playback = await playback(browser, file, shape);
        save();
      }
    }
  });
  console.log(JSON.stringify(report, null, 2));
  for (const data of Object.values(report)) {
    assert.ok(data.ssim.wrap >= data.ssim.p05 && data.ssim.cloud >= data.ssim.p05, "Visible reset risk");
    for (const { playback } of [data.av1, data.hevc]) {
      assert.ok(playback.totalVideoFrames >= 239 && playback.droppedVideoFrames === 0, "Check cover playback");
    }
  }
  assert.ok(report.watershed.vmaf >= 87, "Check wide AV1 detail");
  console.log("Review both contact sheets and watch both loops before handoff.", folder);
}
