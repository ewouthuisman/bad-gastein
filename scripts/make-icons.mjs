// Rasterises the app icon (night sky, mountain, sun) into PNGs without external deps, and the iPhone splash
// screens: the icon on the app's background, one per screen size (iOS shows white without an exact match).
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** The icon's colour at (u, v), both 0..1. */
function icon(u, v) {
  let r = 15 + v * 20;
  let g = 27 + v * 30;
  let b = 45 + v * 40;
  if (Math.hypot(u - 0.7, v - 0.3) < 0.11) [r, g, b] = [255, 181, 71];
  const ridge = Math.max(1 - Math.abs(u - 0.42) * 1.6, 0.8 - Math.abs(u - 0.78) * 1.8);
  const surface = 1 - ridge * 0.62 - 0.08;
  if (v > surface) {
    const snow = v < surface + 0.14 && ridge > 0.62;
    [r, g, b] = snow ? [238, 243, 250] : [47, 72, 110];
  }
  return [r, g, b];
}

function png(width, height, pixel) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const o = y * stride + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const square = (size) => png(size, size, (x, y) => icon(x / size, y / size));

/** The icon, with rounded corners, in the middle of a screen in the app's background colour (--bg). */
function splash(width, height) {
  const side = Math.round(width * 0.3);
  const left = (width - side) / 2;
  const top = (height - side) / 2;
  const radius = side * 0.22;
  return png(width, height, (x, y) => {
    const u = (x - left) / side;
    const v = (y - top) / side;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return [15, 27, 45];
    const dx = Math.max(radius - (x - left), x - left - (side - radius), 0);
    const dy = Math.max(radius - (y - top), y - top - (side - radius), 0);
    return Math.hypot(dx, dy) > radius ? [15, 27, 45] : icon(u, v);
  });
}

// Portrait iPhones: CSS width × height and pixel ratio. Keep in step with the <link> tags in index.html.
const SPLASH = [
  [440, 956, 3],
  [430, 932, 3],
  [428, 926, 3],
  [414, 896, 3],
  [414, 896, 2],
  [402, 874, 3],
  [393, 852, 3],
  [390, 844, 3],
  [375, 812, 3],
  [375, 667, 2],
];

writeFileSync('public/icons/icon-192.png', square(192));
writeFileSync('public/icons/icon-512.png', square(512));
writeFileSync('public/icons/apple-touch-icon.png', square(180));

mkdirSync('public/splash', { recursive: true });
for (const [w, h, ratio] of SPLASH)
  writeFileSync(`public/splash/${w * ratio}x${h * ratio}.png`, splash(w * ratio, h * ratio));

// The tags for index.html, printed so they never drift from the files.
for (const [w, h, ratio] of SPLASH)
  console.log(
    `<link rel="apple-touch-startup-image" href="splash/${w * ratio}x${h * ratio}.png" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait)" />`,
  );
