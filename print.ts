// Renders a whole notebook as ANSI text, for previews: node app.ts --print [--width N] file.ipynb
//
// It writes straight from the viewer's layout instead of drawing a screen and reading it back:
// each span's style id is looked up in tui's style table, and plots are fitted to their cells as
// they're decoded, then drawn in half blocks by the same rules as tui's canvas.
import { createTestApp, type Frame, type Line, widthOf } from "tui"
import { decodePngFitted } from "./png.ts"
import { createViewer, type ImageBlock, type Notebook } from "./viewer.ts"

// tui's style table: attribute bits, and colors as -1 (default), a palette index, or RGB | 0xrrggbb.
const RGB = 0x1000000
const PACKED = 0x80000000
const ATTRIBUTES: [number, string][] = [
  [1, "1"], // bold
  [2, "2"], // dim
  [4, "3"], // italic
  [8, "4"], // underline
  [16, "7"], // inverse
  [32, "9"], // strikethrough
]
const RESET = "\x1b[0m"

function color(value: number, ground: 38 | 48) {
  if (value < 0) return ""
  if (value & RGB) return `;${ground};2;${(value >> 16) & 255};${(value >> 8) & 255};${value & 255}`
  return `;${ground};5;${value}`
}

/** The SGR sequence of each style id, built once, and whether it has a background. */
function styleCodes(frame: Frame) {
  const { attributes, foregrounds, backgrounds } = frame.styles
  const codes: string[] = []
  return {
    code(id: number) {
      let code = codes[id]
      if (code === undefined) {
        if (id >= PACKED) code = RESET // the layout never uses packed colors
        else {
          code = "\x1b[0" + color(foregrounds[id] ?? -1, 38) + color(backgrounds[id] ?? -1, 48)
          for (const [bit, sgr] of ATTRIBUTES) if ((attributes[id] ?? 0) & bit) code += ";" + sgr
          code += "m"
        }
        codes[id] = code
      }
      return code
    },
    hasBackground: (id: number) => id < PACKED && (backgrounds[id] ?? -1) >= 0,
  }
}
type Codes = ReturnType<typeof styleCodes>

// Printable ASCII is one column a character, so its width needs no lookup.
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/

/** A row's spans clipped to `width` columns, never splitting a wide character. */
function clip(line: Line, width: number) {
  const spans: { text: string; style: number }[] = []
  let used = 0
  for (const span of line) {
    if (!span.text || used >= width) continue
    let text = span.text
    let w = PRINTABLE_ASCII.test(text) ? text.length : widthOf(text)
    if (used + w > width) {
      let fit = ""
      w = 0
      for (const ch of text) {
        const cw = widthOf(ch)
        if (used + w + cw > width) break
        fit += ch
        w += cw
      }
      text = fit
    }
    used += w
    if (text) spans.push({ text, style: span.style })
  }
  return spans
}

/** Spans as text: a code only where the style changes, trailing blanks with no background dropped. */
function write(spans: { text: string; code: string; background: boolean }[]) {
  while (spans.length) {
    const last = spans[spans.length - 1]
    if (last.background) break
    const trimmed = last.text.replace(/\s+$/, "")
    if (trimmed) {
      last.text = trimmed
      break
    }
    spans.pop()
  }
  let out = ""
  let previous = ""
  for (const span of spans) {
    if (span.code !== previous) out += span.code
    previous = span.code
    out += span.text
  }
  return out + RESET
}

/** Control characters as their visible symbols (ESC as ␛), as tui draws them, so none reach the terminal. */
const visible = (text: string) =>
  text.replace(/[\x00-\x1f\x7f]/g, (ch) => String.fromCharCode(ch === "\x7f" ? 0x2421 : 0x2400 + ch.charCodeAt(0)))

const textSpans = (line: Line, width: number, codes: Codes) =>
  clip(line, width).map((span) => ({
    text: visible(span.text),
    code: codes.code(span.style),
    background: codes.hasBackground(span.style),
  }))

const rgbCode = (fg: number, bg: number) =>
  `\x1b[0;38;2;${(fg >> 16) & 255};${(fg >> 8) & 255};${fg & 255}` +
  (bg < 0 ? "" : `;48;2;${(bg >> 16) & 255};${(bg >> 8) & 255};${bg & 255}`) +
  "m"

/** An image's cells, row by row: half blocks, the top pixel in the text and the bottom behind it. */
function imageCells(block: ImageBlock) {
  const fitted = decodePngFitted(block.source.bytes, block.columns, block.rows * 2)
  const pixel = (column: number, y: number) => {
    if (!fitted) return -1
    const x = column - fitted.left
    const row = y - fitted.top
    if (x < 0 || row < 0 || x >= fitted.width || row >= fitted.height) return -1
    const at = (row * fitted.width + x) * 4
    const p = fitted.pixels
    return p[at + 3] ? (p[at] << 16) | (p[at + 1] << 8) | p[at + 2] : -1
  }
  const rows: { text: string; code: string; background: boolean }[][] = []
  for (let row = 0; row < block.rows; row++) {
    const cells: { text: string; code: string; background: boolean }[] = []
    for (let column = 0; column < block.columns; column++) {
      const top = pixel(column, row * 2)
      const bottom = pixel(column, row * 2 + 1)
      if (top < 0 && bottom < 0) cells.push({ text: " ", code: RESET, background: false })
      else if (top === bottom) cells.push({ text: "█", code: rgbCode(top, -1), background: false })
      else if (bottom < 0) cells.push({ text: "▀", code: rgbCode(top, -1), background: false })
      else if (top < 0) cells.push({ text: "▄", code: rgbCode(bottom, -1), background: false })
      else cells.push({ text: "▀", code: rgbCode(top, bottom), background: true })
    }
    rows.push(cells)
  }
  return rows
}

/** A plot in the printed text: its first row, its size in cells, and its PNG. */
export interface PrintedImage {
  start: number
  rows: number
  columns: number
  png: Uint8Array
}

export function printNotebook(notebook: Notebook, name: string, width: number, maxRows = Infinity): string {
  return printNotebookWithImages(notebook, name, width, maxRows).text
}

/** The print, and where each plot in it is, so a previewer can draw the real image over its rows. */
export function printNotebookWithImages(
  notebook: Notebook,
  name: string,
  width: number,
  maxRows = Infinity,
): { text: string; images: PrintedImage[] } {
  const viewer = createViewer(notebook, name, () => {}, { maxRows })
  // A one-row test app, only for a frame: the style table and theme the layout draws with.
  let frame: Frame | null = null
  createTestApp({
    columns: width,
    rows: 1,
    view: (f) => {
      frame ??= f
    },
  })
  const { lines, images } = viewer.printable(frame!, width)
  const codes = styleCodes(frame!)
  const rows = Math.min(lines.length, maxRows)
  const imageAt = new Map<number, ImageBlock>()
  for (const block of images) if (block.start < rows) imageAt.set(block.start, block)

  const out: string[] = []
  for (let y = 0; y < rows; y++) {
    const block = imageAt.get(y)
    if (!block) {
      out.push(write(textSpans(lines[y], width, codes)))
      continue
    }
    // An image starts two columns in, after the rail.
    const picture = imageCells(block)
    for (let r = 0; r < block.rows && y + r < rows; r++) {
      const rail = textSpans(lines[y + r], 2, codes)
      const pad = 2 - rail.reduce((sum, span) => sum + widthOf(span.text), 0)
      if (pad > 0) rail.push({ text: " ".repeat(pad), code: RESET, background: false })
      out.push(write([...rail, ...picture[r].slice(0, Math.max(0, width - 2))]))
    }
    y += block.rows - 1
  }
  const printed = images
    .filter((block) => block.start + block.rows <= rows)
    .map((block) => ({ start: block.start, rows: block.rows, columns: block.columns, png: block.source.bytes }))
  return { text: out.join("\n") + "\n", images: printed }
}
