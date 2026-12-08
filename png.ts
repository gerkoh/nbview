// A small PNG decoder: 8-bit greyscale, RGB, palette, grey+alpha and RGBA, not interlaced.
// Enough for the images matplotlib and friends write into notebooks.
import { inflateSync } from "node:zlib"

export interface Decoded {
  width: number
  height: number
  pixels: Uint8Array // RGBA, row by row
}

export function decodePng(data: Uint8Array): Decoded | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (view.getUint32(0) !== 0x89504e47) return null
  let pos = 8
  let width = 0
  let height = 0
  let depth = 0
  let type = 0
  let interlace = 0
  let palette: Uint8Array | null = null
  let alpha: Uint8Array | null = null
  const chunks: Uint8Array[] = []
  while (pos + 8 <= data.length) {
    const length = view.getUint32(pos)
    const name = String.fromCharCode(...data.subarray(pos + 4, pos + 8))
    const body = data.subarray(pos + 8, pos + 8 + length)
    if (name === "IHDR") {
      const header = new DataView(body.buffer, body.byteOffset, body.byteLength)
      width = header.getUint32(0)
      height = header.getUint32(4)
      depth = body[8]
      type = body[9]
      interlace = body[12]
    } else if (name === "PLTE") palette = body
    else if (name === "tRNS") alpha = body
    else if (name === "IDAT") chunks.push(body)
    else if (name === "IEND") break
    pos += 12 + length
  }
  if (depth !== 8 || interlace !== 0 || width === 0) return null
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]
  if (!channels) return null
  const raw = inflateSync(Buffer.concat(chunks))
  const stride = width * channels
  const out = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const row = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[row + x - channels] : 0
      const b = y > 0 ? out[row - stride + x] : 0
      const c = x >= channels && y > 0 ? out[row - stride + x - channels] : 0
      let value = raw[src + x]
      if (filter === 1) value += a
      else if (filter === 2) value += b
      else if (filter === 3) value += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[row + x] = value & 255
    }
  }
  const pixels = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const s = i * channels
    const d = i * 4
    if (type === 6) pixels.set(out.subarray(s, s + 4), d)
    else if (type === 2) {
      pixels.set(out.subarray(s, s + 3), d)
      pixels[d + 3] = 255
    } else if (type === 0 || type === 4) {
      pixels[d] = pixels[d + 1] = pixels[d + 2] = out[s]
      pixels[d + 3] = type === 4 ? out[s + 1] : 255
    } else if (palette) {
      const index = out[s]
      pixels.set(palette.subarray(index * 3, index * 3 + 3), d)
      pixels[d + 3] = alpha && index < alpha.length ? alpha[index] : 255
    }
  }
  return { width, height, pixels }
}
