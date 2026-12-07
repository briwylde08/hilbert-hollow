/**
 * How much of a sprite PixelLab actually drew. Now and then it returns a picture that is nearly empty (a "french
 * drain" once came back as a green blob 11 pixels wide on a 32 pixel canvas); measuring the drawn area lets the
 * register ask for it again. Reads 8-bit RGBA PNGs without interlacing, which is what PixelLab sends; anything
 * else measures as null and is accepted as it is.
 */
export type Drawn = { width: number; height: number; drawnW: number; drawnH: number; opaque: number };

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function measurePng(png: ArrayBuffer | Uint8Array): Promise<Drawn | null> {
  try {
    const b = png instanceof Uint8Array ? png : new Uint8Array(png);
    if (b.length < 33 || u32(b, 0) !== 0x89504e47) return null;
    let width = 0, height = 0, ok = false;
    const idat: Uint8Array[] = [];
    for (let i = 8; i + 12 <= b.length; ) {
      const n = u32(b, i);
      const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
      const body = b.subarray(i + 8, i + 8 + n);
      if (type === "IHDR") {
        width = u32(body, 0);
        height = u32(body, 4);
        ok = body[8] === 8 && body[9] === 6 && body[12] === 0; // 8-bit RGBA, not interlaced
      } else if (type === "IDAT") idat.push(body);
      i += 12 + n;
    }
    if (!ok || !width || !height || width > 512 || height > 512) return null;
    const packed = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of idat) { packed.set(c, at); at += c.length; }
    const raw = await inflate(packed);
    const stride = width * 4;
    if (raw.length < (stride + 1) * height) return null;
    let prev = new Uint8Array(stride);
    let minX = width, maxX = -1, minY = height, maxY = -1, opaque = 0;
    for (let y = 0; y < height; y++) {
      const start = y * (stride + 1);
      const filter = raw[start];
      const line = raw.slice(start + 1, start + 1 + stride);
      for (let x = 0; x < stride; x++) {
        const a = x >= 4 ? line[x - 4] : 0, up = prev[x], c = x >= 4 ? prev[x - 4] : 0;
        let add = 0;
        if (filter === 1) add = a;
        else if (filter === 2) add = up;
        else if (filter === 3) add = (a + up) >> 1;
        else if (filter === 4) {
          const pa = Math.abs(up - c), pb = Math.abs(a - c), pc = Math.abs(a + up - 2 * c);
          add = pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
        }
        line[x] = (line[x] + add) & 255;
      }
      for (let x = 0; x < width; x++) {
        if (line[x * 4 + 3] === 0) continue;
        opaque++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      prev = line;
    }
    return { width, height, drawnW: maxX < 0 ? 0 : maxX - minX + 1, drawnH: maxY < 0 ? 0 : maxY - minY + 1, opaque };
  } catch {
    return null;
  }
}

/** Too small to be worth showing: nothing drawn, or the drawing's longer side is under half the canvas. */
export const tooSmall = (d: Drawn | null): boolean => !!d && Math.max(d.drawnW, d.drawnH) * 2 < Math.max(d.width, d.height);
