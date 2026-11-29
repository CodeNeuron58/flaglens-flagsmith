// Places the 19 voice clips on the demo video's timeline and mixes them in.
// Usage: node mix.cjs <video.mp4> <voice-dir> <out.mp4>
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const [video, voiceDir, out] = process.argv.slice(2);
// Intended start (seconds) of each clip in the final video, from private/voiceover.md.
const targets = [0.6, 5.7, 10.6, 17.1, 26.1, 32.1, 38.0, 54.5, 62.0, 95.1, 98.1, 105.2, 110.0, 118.3, 126.8, 143.0, 148.0, 153.3, 158.4];
const dur = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

const clips = targets.map((t, i) => {
  const file = path.join(voiceDir, `${String(i + 1).padStart(2, '0')}.mp3`);
  return { file, target: t, len: dur(file) };
});
let prevEnd = 0;
for (const c of clips) {
  c.start = Math.max(c.target, prevEnd + 0.25);
  prevEnd = c.start + c.len;
  console.log(path.basename(c.file), 'target', c.target.toFixed(1), 'start', c.start.toFixed(2), 'end', prevEnd.toFixed(2), c.start - c.target > 0.05 ? `(+${(c.start - c.target).toFixed(1)}s)` : '');
}
const videoLen = dur(video);
const total = Math.max(videoLen, prevEnd + 1.0);
console.log('video', videoLen.toFixed(1), 'voice ends', prevEnd.toFixed(1), 'output', total.toFixed(1));

const inputs = ['-y', '-loglevel', 'error', '-i', video];
for (const c of clips) inputs.push('-i', c.file);
const parts = clips.map((c, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(c.start * 1000)}:all=1,volume=1.6[a${i}]`);
const mix = `${clips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,apad,atrim=0:${total.toFixed(2)},loudnorm=I=-16:TP=-1.5:LRA=11[aout]`;
const pad = total > videoLen ? `[0:v]tpad=stop_mode=clone:stop_duration=${(total - videoLen + 0.1).toFixed(2)}[vout]` : '[0:v]null[vout]';
execFileSync(
  'ffmpeg',
  [...inputs, '-filter_complex', [...parts, mix, pad].join(';'), '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-t', total.toFixed(2), '-movflags', '+faststart', out],
  { stdio: 'inherit' },
);
console.log('done', out);
