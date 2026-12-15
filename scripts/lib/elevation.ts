// Height above sea level from the public AWS terrain tiles (Terrarium PNGs, Mapzen/Tilezen; free, no key).
import { inflateSync } from 'node:zlib';

const TILE_URL = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
/** Zoom 13: one pixel is about 13 m here, plenty for walking times. */
const ZOOM = 13;

interface Image {
  width: number;
  height: number;
  rgb: Uint8Array;
}

/** Just enough PNG: 8-bit RGB or RGBA, not interlaced, which is what the tiles are. */
export function decodePng(buf: Buffer): Image {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8;
  let width = 0,
    height = 0,
    channels = 3;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const [depth, colour, , , interlace] = [data[8], data[9], data[10], data[11], data[12]];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace) throw new Error('unsupported PNG');
      channels = colour === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 3);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let v = line[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a),
          pb = Math.abs(p - b),
          pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < width; x++) out.set(cur.subarray(x * channels, x * channels + 3), (y * width + x) * 3);
    prev = cur;
  }
  return { width, height, rgb: out };
}

const tiles = new Map<string, Promise<Image>>();

function tile(x: number, y: number): Promise<Image> {
  const key = `${x}/${y}`;
  if (!tiles.has(key)) {
    tiles.set(
      key,
      fetch(TILE_URL(ZOOM, x, y)).then(async (r) => {
        if (!r.ok) throw new Error(`terrain tile ${key}: ${r.status}`);
        return decodePng(Buffer.from(await r.arrayBuffer()));
      }),
    );
  }
  return tiles.get(key)!;
}

/** Metres above sea level at a point, bilinear between the tile's pixels. */
export async function elevation(lat: number, lng: number): Promise<number> {
  const n = 2 ** ZOOM;
  const fx = ((lng + 180) / 360) * n * 256;
  const r = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n * 256;
  const at = async (px: number, py: number) => {
    const img = await tile(Math.floor(px / 256), Math.floor(py / 256));
    const i = ((py % 256) * 256 + (px % 256)) * 3;
    return img.rgb[i] * 256 + img.rgb[i + 1] + img.rgb[i + 2] / 256 - 32768;
  };
  const x0 = Math.floor(fx - 0.5),
    y0 = Math.floor(fy - 0.5);
  const tx = fx - 0.5 - x0,
    ty = fy - 0.5 - y0;
  const [a, b, c, d] = await Promise.all([at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)]);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** Sets `ele` (whole metres) on every point. */
export async function addElevation(points: { lat: number; lng: number; ele?: number }[]): Promise<void> {
  for (const p of points) p.ele = Math.round(await elevation(p.lat, p.lng));
}
