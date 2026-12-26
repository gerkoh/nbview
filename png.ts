// A small PNG decoder: 8-bit greyscale, RGB, palette, grey+alpha and RGBA, not interlaced.
// Enough for the images matplotlib and friends write into notebooks.
//
// It is written for speed: each row's filter runs as its own tight loop over typed arrays.
// `decodePng` returns every pixel, for a terminal that shows the image itself; `decodePngFitted`
// averages the image down to a small size as it unfilters, keeping two rows of the full image,
// for half blocks.
import { deflateSync, inflateSync } from "node:zlib"

export interface Decoded {
  width: number
  height: number
  pixels: Uint8Array // RGBA, row by row
}

interface Png {
  width: number
  height: number
  type: number
  bpp: number // bytes a pixel
  idat: Uint8Array[]
  palette: Uint8Array | null
  alpha: Uint8Array | null
}

const be32 = (data: Uint8Array, at: number) =>
  ((data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3]) >>> 0

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

/** The chunks of a PNG this decoder can read, or null. Reads no pixels. */
function parse(data: Uint8Array): Png | null {
  if (data.length < 33 || be32(data, 0) !== 0x89504e47) return null
  let pos = 8
  let width = 0
  let height = 0
  let depth = 0
  let type = 0
  let interlace = 0
  let palette: Uint8Array | null = null
  let alpha: Uint8Array | null = null
  const idat: Uint8Array[] = []
  while (pos + 8 <= data.length) {
    const length = be32(data, pos)
    const name = String.fromCharCode(data[pos + 4], data[pos + 5], data[pos + 6], data[pos + 7])
    const body = data.subarray(pos + 8, pos + 8 + length)
    if (name === "IHDR") {
      width = be32(body, 0)
      height = be32(body, 4)
      depth = body[8]
      type = body[9]
      interlace = body[12]
    } else if (name === "PLTE") palette = body
    else if (name === "tRNS") alpha = body
    else if (name === "IDAT") idat.push(body)
    else if (name === "IEND") break
    pos += 12 + length
  }
  const bpp = CHANNELS[type]
  if (depth !== 8 || interlace !== 0 || width === 0 || height === 0 || !bpp) return null
  return { width, height, type, bpp, idat, palette, alpha }
}

/** A PNG's size, from its header alone, or null when this decoder can't read it. */
export function pngSize(data: Uint8Array): { width: number; height: number } | null {
  const png = parse(data)
  return png && { width: png.width, height: png.height }
}

/** The image's filtered rows, or null when its data is damaged or cut short. */
function inflate(png: Png): Uint8Array | null {
  try {
    const raw = inflateSync(png.idat.length === 1 ? png.idat[0] : Buffer.concat(png.idat))
    return raw.length >= (png.width * png.bpp + 1) * png.height ? raw : null
  } catch {
    return null
  }
}

export function decodePng(data: Uint8Array): Decoded | null {
  const png = parse(data)
  if (!png) return null
  const { width, height, type, bpp, palette, alpha } = png
  const raw = inflate(png)
  if (!raw) return null
  const stride = width * bpp
  const out = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const row = out.subarray(y * stride, (y + 1) * stride)
    unfilter(raw, y * (stride + 1), row, y > 0 ? out.subarray((y - 1) * stride, y * stride) : null, stride, bpp)
  }
  if (type === 6) return { width, height, pixels: out }
  const pixels = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) rgbaOf(out, i * bpp, type, palette, alpha, pixels, i * 4)
  return { width, height, pixels }
}

export interface Fitted {
  width: number // the image's size inside the box, its shape kept
  height: number
  left: number // where it sits in the box, centered
  top: number
  pixels: Uint8Array // RGBA; a pixel with alpha 0 is left empty
}

/**
 * The image fitted into a box of `boxWidth` by `boxHeight` pixels, centered, each pixel the
 * average of the image pixels it covers, as tui's half-block images are. Only two rows of the
 * full image are ever held.
 */
export function decodePngFitted(data: Uint8Array, boxWidth: number, boxHeight: number): Fitted | null {
  const png = parse(data)
  if (!png) return null
  const { width: W, height: H, type, bpp, palette, alpha } = png
  const scale = Math.min(boxWidth / W, boxHeight / H)
  const width = Math.max(1, Math.round(W * scale))
  const height = Math.max(1, Math.round(H * scale))
  const left = Math.floor((boxWidth - width) / 2)
  const top = Math.floor((boxHeight - height) / 2)
  const pixels = new Uint8Array(width * height * 4)

  // Growing a small image repeats its pixels: decode it whole and sample.
  if (width > W || height > H) {
    const full = decodePng(data)
    if (!full) return null
    for (let y = 0; y < height; y++) {
      const fromY = Math.floor((y * H) / height)
      const toY = Math.max(fromY + 1, Math.floor(((y + 1) * H) / height))
      for (let x = 0; x < width; x++) {
        const fromX = Math.floor((x * W) / width)
        const toX = Math.max(fromX + 1, Math.floor(((x + 1) * W) / width))
        let r = 0, g = 0, b = 0, a = 0
        for (let sy = fromY; sy < toY; sy++) {
          for (let sx = fromX; sx < toX; sx++) {
            const at = (sy * W + sx) * 4
            r += full.pixels[at]
            g += full.pixels[at + 1]
            b += full.pixels[at + 2]
            a += full.pixels[at + 3]
          }
        }
        put(pixels, (y * width + x) * 4, r, g, b, a, (toY - fromY) * (toX - fromX))
      }
    }
    return { width, height, left, top, pixels }
  }

  // Shrinking: every image row and column falls in exactly one target row and column.
  const startX = new Int32Array(width + 1) // target column x covers image columns startX[x]..startX[x+1]
  for (let x = 0; x < width; x++) startX[x] = Math.floor((x * W) / width)
  startX[width] = W
  const raw = inflate(png)
  if (!raw) return null
  const stride = W * bpp
  let previous = new Uint8Array(stride)
  let current = new Uint8Array(stride)
  const sums = new Uint32Array(width * 4) // at most 255 × the pixels one target pixel covers
  const rgba = new Uint8Array(W * 4) // one image row as RGBA, for colour types other than RGBA
  let y = 0
  let fromY = 0
  let toY = Math.max(1, Math.floor(H / height))
  for (let sy = 0; sy < H; sy++) {
    unfilter(raw, sy * (stride + 1), current, sy > 0 ? previous : null, stride, bpp)
    let row = current
    if (type !== 6) {
      for (let sx = 0; sx < W; sx++) rgbaOf(current, sx * bpp, type, palette, alpha, rgba, sx * 4)
      row = rgba
    }
    // Each target column sums its own run of image pixels in locals, then adds them once.
    for (let x = 0, t = 0; x < width; x++, t += 4) {
      let r = 0, g = 0, b = 0, a = 0
      for (let at = startX[x] * 4, end = startX[x + 1] * 4; at < end; at += 4) {
        r += row[at]
        g += row[at + 1]
        b += row[at + 2]
        a += row[at + 3]
      }
      sums[t] += r
      sums[t + 1] += g
      sums[t + 2] += b
      sums[t + 3] += a
    }
    if (sy + 1 === toY) {
      // The last image row of target row y: write its averages.
      const rows = toY - fromY
      for (let x = 0; x < width; x++) {
        const t = x * 4
        put(pixels, (y * width + x) * 4, sums[t], sums[t + 1], sums[t + 2], sums[t + 3], rows * (startX[x + 1] - startX[x]))
      }
      sums.fill(0)
      y++
      fromY = toY
      toY = y + 1 >= height ? H : Math.max(fromY + 1, Math.floor(((y + 1) * H) / height))
    }
    const swap = previous
    previous = current
    current = swap
  }
  return { width, height, left, top, pixels }
}

/** Writes an averaged pixel; one that is mostly transparent stays empty, as tui leaves it. */
function put(pixels: Uint8Array, at: number, r: number, g: number, b: number, a: number, count: number) {
  if (a / count < 128) return
  pixels[at] = Math.round(r / count)
  pixels[at + 1] = Math.round(g / count)
  pixels[at + 2] = Math.round(b / count)
  pixels[at + 3] = 255
}

/** One unfiltered pixel of any colour type, as RGBA into `out` at `to`. */
function rgbaOf(row: Uint8Array, at: number, type: number, palette: Uint8Array | null, alpha: Uint8Array | null, out: Uint8Array, to: number) {
  if (type === 6) {
    out[to] = row[at]
    out[to + 1] = row[at + 1]
    out[to + 2] = row[at + 2]
    out[to + 3] = row[at + 3]
  } else if (type === 2) {
    out[to] = row[at]
    out[to + 1] = row[at + 1]
    out[to + 2] = row[at + 2]
    out[to + 3] = 255
  } else if (type === 0 || type === 4) {
    out[to] = out[to + 1] = out[to + 2] = row[at]
    out[to + 3] = type === 4 ? row[at + 1] : 255
  } else if (palette) {
    const index = row[at]
    out[to] = palette[index * 3]
    out[to + 1] = palette[index * 3 + 1]
    out[to + 2] = palette[index * 3 + 2]
    out[to + 3] = alpha && index < alpha.length ? alpha[index] : 255
  }
}

/** Undoes one row's filter, from `raw` (its filter byte first) into `out`. Uint8Array wraps mod 256. */
function unfilter(raw: Uint8Array, src: number, out: Uint8Array, up: Uint8Array | null, stride: number, bpp: number) {
  const filter = raw[src++]
  switch (filter) {
    case 0:
      out.set(raw.subarray(src, src + stride))
      break
    case 1:
      for (let x = 0; x < bpp; x++) out[x] = raw[src + x]
      for (let x = bpp; x < stride; x++) out[x] = raw[src + x] + out[x - bpp]
      break
    case 2:
      if (!up) out.set(raw.subarray(src, src + stride))
      else for (let x = 0; x < stride; x++) out[x] = raw[src + x] + up[x]
      break
    case 3:
      if (!up) {
        for (let x = 0; x < bpp; x++) out[x] = raw[src + x]
        for (let x = bpp; x < stride; x++) out[x] = raw[src + x] + (out[x - bpp] >> 1)
      } else {
        for (let x = 0; x < bpp; x++) out[x] = raw[src + x] + (up[x] >> 1)
        for (let x = bpp; x < stride; x++) out[x] = raw[src + x] + ((out[x - bpp] + up[x]) >> 1)
      }
      break
    case 4:
      if (!up) {
        // With no row above, Paeth picks the left byte.
        for (let x = 0; x < bpp; x++) out[x] = raw[src + x]
        for (let x = bpp; x < stride; x++) out[x] = raw[src + x] + out[x - bpp]
      } else {
        for (let x = 0; x < bpp; x++) out[x] = raw[src + x] + up[x]
        for (let x = bpp; x < stride; x++) {
          const a = out[x - bpp]
          const b = up[x]
          const c = up[x - bpp]
          let pa = b - c
          let pb = a - c
          let pc = pa + pb
          if (pa < 0) pa = -pa
          if (pb < 0) pb = -pb
          if (pc < 0) pc = -pc
          out[x] = raw[src + x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
        }
      }
      break
  }
}

// ---------- encoding, for the yazi preview's enlarged plots ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array, start: number, end: number) {
  let c = 0xffffffff
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** An RGBA image as a PNG: each row unfiltered, the whole compressed with zlib. */
export function encodePng(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * 4
  const raw = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  const idat = deflateSync(raw, { level: 1 })
  const out = new Uint8Array(8 + 25 + 12 + idat.length + 12)
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let at = 8
  const u32 = (value: number) => {
    out[at++] = (value >>> 24) & 255
    out[at++] = (value >>> 16) & 255
    out[at++] = (value >>> 8) & 255
    out[at++] = value & 255
  }
  const chunk = (name: string, body: Uint8Array) => {
    u32(body.length)
    const start = at
    for (let i = 0; i < 4; i++) out[at++] = name.charCodeAt(i)
    out.set(body, at)
    at += body.length
    u32(crc32(out, start, at))
  }
  const header = new Uint8Array(13)
  header.set([(width >>> 24) & 255, (width >>> 16) & 255, (width >>> 8) & 255, width & 255])
  header.set([(height >>> 24) & 255, (height >>> 16) & 255, (height >>> 8) & 255, height & 255], 4)
  header.set([8, 6, 0, 0, 0], 8) // 8-bit RGBA, not interlaced
  chunk("IHDR", header)
  chunk("IDAT", idat)
  chunk("IEND", new Uint8Array(0))
  return out
}

/** A PNG enlarged `scale` times, each pixel repeated; the PNG as it was when it can't be read. */
export function enlargePng(png: Uint8Array, scale: number): Uint8Array {
  const image = scale > 1 ? decodePng(png) : null
  if (!image) return png
  const width = image.width * scale
  const height = image.height * scale
  const out = new Uint8Array(width * height * 4)
  const source = new Uint32Array(image.pixels.buffer, image.pixels.byteOffset, image.width * image.height)
  const target = new Uint32Array(out.buffer)
  for (let y = 0; y < height; y++) {
    const from = ((y / scale) | 0) * image.width
    const row = y * width
    for (let x = 0; x < width; x++) target[row + x] = source[from + ((x / scale) | 0)]
  }
  return encodePng(out, width, height)
}
