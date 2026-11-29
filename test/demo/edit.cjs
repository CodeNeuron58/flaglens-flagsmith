// Builds the final demo video: trims the raw take, burns in the timed captions, and adds an
// intro and an outro card. Usage: node edit.cjs <take-dir>
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2]);
const events = JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));
const { started } = JSON.parse(fs.readFileSync(path.join(dir, 'recording.json'), 'utf8'));
fs.copyFileSync('C:/Windows/Fonts/segoeuib.ttf', path.join(dir, 'bold.ttf'));
fs.copyFileSync('C:/Windows/Fonts/segoeui.ttf', path.join(dir, 'regular.ttf'));

const W = 1920;
const H = 1200;
const t = (e) => (e.t - started) / 1000;
const start = t(events[0]) - 1.2;
const end = t(events[events.length - 1]);

/** Splits a long caption into two balanced lines. */
function wrap(text, max = 72) {
  if (text.length <= max) return text;
  const mid = Math.floor(text.length / 2);
  let cut = text.lastIndexOf(' ', mid);
  const after = text.indexOf(' ', mid);
  if (cut < 0 || (after >= 0 && after - mid < mid - cut)) cut = after;
  return `${text.slice(0, cut)}\n${text.slice(cut + 1)}`;
}

const filters = [`trim=start=${start.toFixed(2)}:end=${end.toFixed(2)}`, 'setpts=PTS-STARTPTS', `scale=${W}:${H}:flags=lanczos`];
events.slice(0, -1).forEach((e, i) => {
  const from = Math.max(0, t(e) - start);
  const to = t(events[i + 1]) - start;
  const file = `cap${i}.txt`;
  fs.writeFileSync(path.join(dir, file), wrap(e.text));
  const lines = wrap(e.text).split('\n').length;
  const boxH = lines === 1 ? 92 : 148;
  filters.push(
    `drawbox=x=0:y=ih-${boxH + 40}:w=iw:h=${boxH}:color=black@0.72:t=fill:enable='between(t,${from.toFixed(2)},${to.toFixed(2)})'`,
    `drawtext=fontfile=bold.ttf:textfile=${file}:fontsize=40:fontcolor=white:line_spacing=12:x=(w-text_w)/2:y=h-${boxH + 40}+(${boxH}-text_h)/2:enable='between(t,${from.toFixed(2)},${to.toFixed(2)})'`,
  );
});

const card = (name, seconds, lines) => {
  const draws = lines
    .map((l, i) => {
      const f = `${name}${i}.txt`;
      fs.writeFileSync(path.join(dir, f), l.text);
      return `drawtext=fontfile=${l.bold ? 'bold' : 'regular'}.ttf:textfile=${f}:fontsize=${l.size}:fontcolor=${l.color ?? 'white'}:x=(w-text_w)/2:y=${l.y}`;
    })
    .join(',');
  execFileSync(
    'ffmpeg',
    ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=0x16141f:s=${W}x${H}:d=${seconds}:r=30`,
      '-vf', `drawbox=x=0:y=0:w=iw:h=14:color=0x6633ff:t=fill,${draws}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', `${name}.mp4`],
    { cwd: dir, stdio: 'inherit' },
  );
};

card('intro', 4.5, [
  { text: 'FlagLens for Flagsmith', size: 104, y: 400, bold: true },
  { text: 'Play a full Toggle Wars round without leaving VS Code', size: 52, y: 560 },
  { text: 'create a flag  ·  pick a metric  ·  split the traffic  ·  ship the winner  ·  clean up', size: 38, y: 660, color: '0xb9a8ff' },
  { text: 'on your own self-hosted Flagsmith', size: 38, y: 730, color: '0x9aa0a6' },
]);
card('outro', 7, [
  { text: 'FlagLens for Flagsmith', size: 92, y: 330, bold: true },
  { text: 'Free on the VS Code Marketplace and Open VSX: search "FlagLens"', size: 46, y: 500 },
  { text: 'github.com/CodeNeuron58/flaglens-flagsmith', size: 46, y: 590, color: '0xb9a8ff' },
  { text: 'Open source (BSD-3-Clause)  ·  one-command self-hosted demo kit', size: 38, y: 700, color: '0x9aa0a6' },
  { text: 'Toggle Wars  ·  Track 03  ·  Build on Open Source Flagsmith', size: 38, y: 820, color: '0x9aa0a6' },
  { text: 'Community extension: not made or endorsed by Flagsmith', size: 30, y: 960, color: '0x6f7378' },
]);

fs.writeFileSync(path.join(dir, 'main.filter'), filters.join(',\n'));
execFileSync(
  'ffmpeg',
  ['-y', '-loglevel', 'error', '-i', 'raw.mp4', '-filter_script:v', 'main.filter', '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', 'main.mp4'],
  { cwd: dir, stdio: 'inherit' },
);
execFileSync(
  'ffmpeg',
  ['-y', '-loglevel', 'error', '-i', 'intro.mp4', '-i', 'main.mp4', '-i', 'outro.mp4',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', 'FlagLens-demo.mp4'],
  { cwd: dir, stdio: 'inherit' },
);
console.log('done', path.join(dir, 'FlagLens-demo.mp4'));
