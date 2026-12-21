// Dry run only. Inspect available tools and the current site contract.
// No video or poster is opened, encoded, installed, removed or published.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const site = new URL('../../../landing/',import.meta.url);
const html=readFileSync(new URL('index.html',site),'utf8');
const section=html.match(/<section id="watershed"[^>]*>([\s\S]*?)<\/section>/)[1];
const sources=Array.from(section.matchAll(/media\/(watershed[\w.-]+)/g),m=>m[1]);
const info=flag=>execFileSync('ffmpeg',['-hide_banner',flag],{encoding:'utf8'});
const video=info('-encoders'),filters=info('-filters');
for(const token of ['libsvtav1','libx265','libx264','libaom-av1','mjpeg'])assert(video.includes(token),token);
for(const token of ['libvmaf','ssim','scale'])assert(filters.includes(token),token);
assert(info('-muxers').includes('avif'));
execFileSync('ffprobe',['-version']);
const formats=[
 ['watershed-tall.avif','libaom-av1',720,1280],
 ['watershed-tall.jpg','mjpeg',720,1280],
 ['watershed.avif','libaom-av1',2560,1440],
 ['watershed.jpg','mjpeg',2560,1440],
 ['watershed-tall.mp4','libx264',720,1280],
 ['watershed.av1.mp4','libsvtav1',2560,1440],
 ['watershed.hevc.mp4','libx265',2560,1440],
 ['watershed.mp4','libx264',1600,900],
];
assert.deepEqual(sources,formats.map(f=>f[0]));
assert(section.includes('muted loop playsinline preload="none"'));
const outputs=formats.map(([name,encoder,width,height])=>({
 name,encoder,width,height,source:name.includes('-tall')?'portrait':'landscape',
 ...(name.endsWith('mp4')?{frames:1080,fps:30,audio:false,faststart:true,format:'yuv420p',
 ...(encoder==='libx265'?{tag:'hvc1'}:{})}:{posterFrame:0})
}));
console.log(JSON.stringify({dryRun:true,outputs},null,2));
