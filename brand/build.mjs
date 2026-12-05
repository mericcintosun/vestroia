#!/usr/bin/env node
// Builds the web app's brand assets from the generated originals in brand/source:
//
//   mascot-sheet.png        -> web/src/assets/brand/taban-*.png   (12 poses, transparent)
//   illustration-sheet.png  -> web/src/assets/brand/how-*.png     (4 tiles, transparent)
//   hero-film.mp4           -> web/public/brand/hero.{webm,mp4}, hero-still.jpg
//   hero.png                -> web/src/app/opengraph-image.jpg
//   banner.png              -> brand/banner.jpg                   (the README's header)
//
// Needs ffmpeg on the PATH. Run: node brand/build.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = `${ROOT}brand/source`;
const IMAGES = `${ROOT}web/src/assets/brand`;
const PUBLIC = `${ROOT}web/public/brand`;
mkdirSync(IMAGES, { recursive: true });
mkdirSync(PUBLIC, { recursive: true });
const ffmpeg = (args, options = {}) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], options);

function load(file, w, h) {
  const buf = execFileSync("ffmpeg", ["-v", "error", "-i", `${SOURCE}/${file}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 28 });
  if (buf.length !== w * h * 3) throw new Error(`${file}: expected ${w}x${h}`);
  return { buf, w, h };
}
const at = (img, x, y) => (y * img.w + x) * 3;
/** The sheet's background colour: the median of its border. */
function background(img) {
  const samples = [];
  for (let x = 4; x < img.w; x += 12) for (const y of [3, img.h - 4]) samples.push(at(img, x, y));
  for (let y = 4; y < img.h; y += 12) for (const x of [3, img.w - 4]) samples.push(at(img, x, y));
  const median = (k) => samples.map((i) => img.buf[i + k]).sort((a, b) => a - b)[samples.length >> 1];
  return [median(0), median(1), median(2)];
}
function distance(img, bg, x, y) {
  const i = at(img, x, y);
  return Math.abs(img.buf[i] - bg[0]) + Math.abs(img.buf[i + 1] - bg[1]) + Math.abs(img.buf[i + 2] - bg[2]);
}
const isWhite = (img, x, y) => {
  const i = at(img, x, y);
  return img.buf[i] > 205 && img.buf[i + 1] > 205 && img.buf[i + 2] > 205;
};
/** First row in [y0, y1) whose longest white run covers at least `share` of the cell: the floor line under a pose. */
function lineTop(img, cell, y0, y1, share) {
  for (let y = y0; y < y1; y++) {
    let run = 0;
    let best = 0;
    for (let x = cell.x; x < cell.x + cell.w; x++) {
      run = isWhite(img, x, y) ? run + 1 : 0;
      if (run > best) best = run;
    }
    if (best >= share * cell.w) return y;
  }
  return undefined;
}
function bbox(img, bg, cell, threshold) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = cell.y; y < cell.y + cell.h; y++)
    for (let x = cell.x; x < cell.x + cell.w; x++)
      if (distance(img, bg, x, y) > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
const pad = (box, margin, img, bottomLimit) => {
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  const right = Math.min(img.w, box.x + box.w + margin);
  const bottom = Math.min(bottomLimit ?? img.h, box.y + box.h + margin);
  return { x, y, w: right - x, h: bottom - y };
};
/** Writes one box of the sheet as a PNG whose alpha is the pixel's distance from the background colour. */
function write(img, bg, box, name) {
  const t0 = 34;
  const t1 = 120;
  const out = Buffer.alloc(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++)
    for (let x = 0; x < box.w; x++) {
      const i = at(img, box.x + x, box.y + y);
      const d = distance(img, bg, box.x + x, box.y + y);
      const o = (y * box.w + x) * 4;
      out[o] = img.buf[i];
      out[o + 1] = img.buf[i + 1];
      out[o + 2] = img.buf[i + 2];
      out[o + 3] = d <= t0 ? 0 : d >= t1 ? 255 : Math.round(((d - t0) / (t1 - t0)) * 255);
    }
  ffmpeg(["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${box.w}x${box.h}`, "-i", "-", `${IMAGES}/${name}.png`], { input: out });
  console.log(`${name}.png ${box.w}x${box.h}`);
}

// Mascot: 4 x 3 poses. The floor line drawn under a pose is cut off; the page draws its own.
{
  const img = load("mascot-sheet.png", 1536, 1024);
  const bg = background(img);
  const names = [
    ["taban-sit", "taban-stand", "taban-walk", "taban-back"],
    ["taban-knead", "taban-tumble", "taban-watch", "taban-peek"],
    ["taban-face-calm", "taban-face-focus", "taban-face-wow", "taban-face-happy"],
  ];
  const rows = [
    { y: 0, h: 336, line: [270, 320] },
    { y: 336, h: 344, line: [620, 672] },
    { y: 680, h: 344, line: undefined },
  ];
  rows.forEach((row, r) => {
    for (let c = 0; c < 4; c++) {
      const cell = { x: c * 384, y: row.y, w: 384, h: row.h };
      const top = row.line === undefined ? undefined : lineTop(img, cell, row.line[0], row.line[1], 0.4);
      const region = top === undefined ? cell : { ...cell, h: top - cell.y };
      write(img, bg, pad(bbox(img, bg, region, 90), 6, img, top), names[r][c]);
    }
  });
}

// Illustrations: 2 x 2 tiles, each kept with its own floor line.
{
  const img = load("illustration-sheet.png", 1536, 1024);
  const bg = background(img);
  const names = [
    ["how-floor", "how-split"],
    ["how-sell", "how-keeper"],
  ];
  for (let r = 0; r < 2; r++)
    for (let c = 0; c < 2; c++) write(img, bg, pad(bbox(img, bg, { x: c * 768, y: r * 512, w: 768, h: 512 }, 90), 14, img), names[r][c]);
}

// Hero film: the first 2.5 s carry stray text labels, so the loop starts after them; it fades in
// and out so that the loop point is not a cut. No sound.
{
  const film = `${SOURCE}/hero-film.mp4`;
  const cut = ["-ss", "2.5", "-i", film, "-t", "7.5", "-an"];
  const filter = "scale=1280:720,fade=t=in:st=0:d=0.6,fade=t=out:st=6.8:d=0.7";
  ffmpeg([...cut, "-vf", `${filter},format=yuv420p`, "-c:v", "libx264", "-crf", "25", "-preset", "slow", "-movflags", "+faststart", `${PUBLIC}/hero.mp4`]);
  ffmpeg([...cut, "-vf", filter, "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "36", "-row-mt", "1", "-cpu-used", "3", "-pix_fmt", "yuv420p", `${PUBLIC}/hero.webm`]);
  ffmpeg(["-ss", "3.4", "-i", film, "-frames:v", "1", "-q:v", "3", `${PUBLIC}/hero-still.jpg`]);
  console.log("hero.mp4, hero.webm, hero-still.jpg");
}

ffmpeg(["-i", `${SOURCE}/hero.png`, "-vf", "crop=1672:878:0:31,scale=1200:630", "-q:v", "3", `${ROOT}web/src/app/opengraph-image.jpg`]);
ffmpeg(["-i", `${SOURCE}/banner.png`, "-vf", "scale=1600:-2", "-q:v", "3", `${ROOT}brand/banner.jpg`]);
console.log("opengraph-image.jpg, banner.jpg");
