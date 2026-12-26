// The notebook viewer: layout, collapsing, search and the outline, as a view and a keys handler
// that app.ts runs in the terminal and test.ts runs headless.
import {
  createImage,
  createMarkdown,
  drawImage,
  drawLines,
  type Frame,
  freeImage,
  type Image,
  Input,
  type Key,
  type Line,
  Listbox,
  matchesShortcut,
  mergeStyles,
  paint,
  type Rect,
  ScrollArea,
  split,
  type StyleInput,
  text,
  truncate,
  widthOf,
  wrap,
} from "tui"
import { parseTable } from "./html.ts"
import { type Block, inlineHtml, inlineMath, splitBlocks } from "./markdown.ts"
import { type Decoded, decodePng, pngSize } from "./png.ts"

// ---------- notebook model ----------

// A file's JSON is taken as it comes: nothing is assumed about it until `cellsOf` has read it into
// cells and outputs, so a notebook that isn't quite one still shows what it has.
export interface Notebook {
  cells?: unknown
  metadata?: unknown
}
export interface Output {
  output_type: string
  // A string or a list of lines, when it's text at all.
  text: unknown
  name: unknown
  // Text formats are a string or a list of lines; others (widgets, JSON) are objects.
  data: Record<string, unknown> | undefined
  ename: unknown
  evalue: unknown
  traceback: unknown
  execution_count: unknown
}
export interface Cell {
  cell_type: "code" | "markdown" | "raw"
  source: string
  outputs: Output[]
  execution_count: number | null
}

/** A notebook text field, which may be a string or a list of lines; anything else is "". */
const joined = (value: unknown): string =>
  typeof value === "string" ? value : Array.isArray(value) ? value.filter((line) => typeof line === "string").join("") : ""
/** Removes terminal sequences from output text: CSI (colors, cursor), OSC (titles, links), others. */
const stripAnsi = (value: string) =>
  value.replace(/\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, "")
/**
 * Output text as a terminal leaves it: a carriage return goes back to the start of the line, so what
 * follows writes over it (progress bars), and a backspace takes back one character.
 */
function overwritten(value: string) {
  if (value.includes("\b")) while (/[^\n\b]\x08/.test(value)) value = value.replace(/[^\n\b]\x08/g, "")
  if (!value.includes("\r")) return value
  return value
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map((row) => (row.includes("\r") ? row.split("\r").reduce((line, part) => part + line.slice(part.length)) : row))
    .join("\n")
}
/** A cell's source, its line ends as \n. */
const sourceOf = (cell: Cell) => joined(cell.source).replace(/\r\n?/g, "\n")
/** Adds rows one at a time: a spread of a very long output overflows the stack. */
function append<T>(into: T[], rows: T[]) {
  for (const row of rows) into.push(row)
}
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
/** An execution count as a prompt shows it: the number, or a blank. */
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? String(value) : " ")
/**
 * A notebook's cells as the viewer reads them, whatever the file holds: anything that isn't a
 * cell is left out, a cell of an unknown type is shown raw, and outputs that aren't outputs go.
 */
function cellsOf(notebook: Notebook): Cell[] {
  const cells: unknown[] = Array.isArray(notebook.cells) ? notebook.cells : []
  return cells.filter(isObject).map((cell) => {
    const outputs: unknown[] = Array.isArray(cell.outputs) ? cell.outputs : []
    return {
      cell_type: cell.cell_type === "code" ? "code" : cell.cell_type === "markdown" ? "markdown" : "raw",
      source: joined(cell.source),
      outputs: outputs.filter(isObject).map((output) => ({
        output_type: typeof output.output_type === "string" ? output.output_type : "",
        text: output.text,
        name: output.name,
        data: isObject(output.data) ? output.data : undefined,
        ename: output.ename,
        evalue: output.evalue,
        traceback: output.traceback,
        execution_count: output.execution_count,
      })),
      execution_count: typeof cell.execution_count === "number" ? cell.execution_count : null,
    }
  })
}
const lineText = (line: Line) => line.map((span) => span.text).join("")

// ---------- palette ----------

const plain: StyleInput = {}
const bar: StyleInput = { bg: "#21262d", fg: "#c9d1d9" }
const accent = {
  code: { fg: "#58a6ff", bold: true } as StyleInput,
  markdown: { fg: "#8b949e" } as StyleInput,
  out: { fg: "#d29922", bold: true } as StyleInput,
  error: { fg: "#f85149" } as StyleInput,
  errorName: { fg: "#f85149", bold: true } as StyleInput,
  stderr: { fg: "#e3b341" } as StyleInput,
  muted: { fg: "#6e7681" } as StyleInput,
  current: { bg: "#1f2937", fg: "#f0f6fc", bold: true } as StyleInput,
  match: { bg: "#5a4a12", fg: "#f0f6fc" } as StyleInput,
  matchCurrent: { bg: "#d29922", fg: "#0d1117", bold: true } as StyleInput,
  tableHead: { bold: true } as StyleInput,
}
const syntax: Record<string, StyleInput> = {
  keyword: { fg: "#ff7b72" },
  string: { fg: "#a5d6ff" },
  comment: { fg: "#8b949e", italic: true },
  number: { fg: "#79c0ff" },
  builtin: { fg: "#d2a8ff" },
  decorator: { fg: "#d2a8ff" },
  plain: {},
}

// ---------- Python highlighting ----------

const KEYWORDS = new Set(
  "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case".split(
    " ",
  ),
)
const BUILTINS = new Set(
  "print len range self super isinstance int float str list dict set tuple type enumerate zip map filter sum min max abs open".split(
    " ",
  ),
)
const TOKEN =
  /(#.*$)|([rbfuRBFU]{0,2}"""[\s\S]*?"""|[rbfuRBFU]{0,2}'''[\s\S]*?'''|[rbfuRBFU]{0,2}"(?:\\.|[^"\\\n])*"|[rbfuRBFU]{0,2}'(?:\\.|[^'\\\n])*')|(@[\w.]+)|(\b\d[\d_]*\.?\d*(?:e[+-]?\d+)?\b)|([A-Za-z_]\w*)/gm

/** Python source as [text, kind] tokens, one array per source line. */
function highlight(source: string): [string, string][][] {
  const tokens: [string, string][] = []
  let last = 0
  for (const match of source.matchAll(TOKEN)) {
    if (match.index! > last) tokens.push([source.slice(last, match.index), "plain"])
    const [whole, comment, string, decorator, number, word] = match
    const kind = comment
      ? "comment"
      : string
        ? "string"
        : decorator
          ? "decorator"
          : number
            ? "number"
            : word && KEYWORDS.has(word)
              ? "keyword"
              : word && BUILTINS.has(word)
                ? "builtin"
                : "plain"
    tokens.push([whole, kind])
    last = match.index! + whole.length
  }
  if (last < source.length) tokens.push([source.slice(last), "plain"])
  const lines: [string, string][][] = [[]]
  for (const [value, kind] of tokens) {
    value.split("\n").forEach((part, i) => {
      if (i > 0) lines.push([])
      if (part) lines.at(-1)!.push([part, kind])
    })
  }
  return lines
}

// ---------- per-cell blocks, laid out once per width ----------

/** A PNG output: its bytes and size, decoded only when it's drawn. */
export interface Picture {
  bytes: Uint8Array
  width: number
  height: number
  decoded?: Decoded | null
}
export interface ImageBlock {
  start: number // row within its part
  rows: number
  columns: number
  source: Picture
  key: string
}
/** A <details> in a markdown cell: its summary's row in the source, and the rows of its body. */
interface Fold {
  row: number
  end: number // after the body's last row
  open: boolean // as the notebook has it (<details open>)
}
interface CellBlock {
  source: Line[]
  outputs: Line[]
  images: ImageBlock[] // inside outputs
  outputCount: number
  folds: Fold[] // in source order, so an outer fold comes before those inside it
}
type Part = "source" | "outputs"
interface Match {
  cell: number
  part: Part
  row: number
  column: number // in characters of the row's text
  length: number
}

/**
 * `maxRows` stops laying out cells once that many rows are ready, so the top of a huge notebook
 * prints as fast as a small one. `slowLayout`: a layout of every cell that takes more than this
 * many milliseconds waits for a resize to end.
 */
/**
 * How plots are shown. `kitty`: the PNG itself, sent once and placed at its cells with the kitty
 * graphics protocol, for terminals that support placement but not tui's Unicode placeholders, such
 * as Rex. `tui`: tui's own drawing, real images in kitty and Ghostty and half blocks elsewhere.
 */
export type ImageMode = "kitty" | "tui"

/** The image mode for this terminal: NBVIEW_IMAGES=kitty|tui wins, then what the terminal is. */
export function imageModeOf(env: Record<string, string | undefined>): ImageMode {
  if (env.NBVIEW_IMAGES === "kitty" || env.NBVIEW_IMAGES === "tui") return env.NBVIEW_IMAGES
  // tui already shows real images in kitty and Ghostty, through placeholders.
  if (env.TERM === "xterm-kitty" || env.TERM === "xterm-ghostty") return "tui"
  return env.TERM_PROGRAM === "rex" || env.TERM_PROGRAM === "WezTerm" ? "kitty" : "tui"
}

export function createViewer(
  notebook: Notebook,
  name: string,
  onQuit: () => void,
  { maxRows = Infinity, images = "tui" as ImageMode, slowLayout = 16 } = {},
) {
  const cells = cellsOf(notebook)
  const metadata = isObject(notebook.metadata) ? notebook.metadata : {}
  const kernel = isObject(metadata.kernelspec) ? metadata.kernelspec.language : undefined
  const named = typeof kernel === "string" && kernel ? kernel : isObject(metadata.language_info) ? metadata.language_info.name : undefined
  const language = typeof named === "string" && named ? named : "python"

  // Layout reads only a PNG's size, from its header; its pixels are decoded when it's drawn.
  const pictures = new Map<Output, Picture | null>()
  const pictureOf = (output: Output) => {
    const png = output.data?.["image/png"]
    if (!png) return null
    if (!pictures.has(output)) {
      const bytes = Buffer.from(joined(png).replace(/\s/g, ""), "base64")
      const size = pngSize(bytes)
      // Every field in one literal: the native build then keeps one object, so `decoded` sticks.
      const picture: Picture | null = size ? { bytes, width: size.width, height: size.height, decoded: undefined } : null
      pictures.set(output, picture)
    }
    return pictures.get(output)!
  }

  // Markdown headings: the level and title of the first heading in each markdown cell.
  const headings = cells.map((cell) => {
    if (cell.cell_type !== "markdown") return null
    const found = /^(#{1,6})[ \t]+(.+)$/m.exec(sourceOf(cell))
    return found ? { level: found[1].length, title: found[2].replace(/[*_`]/g, "").trim() } : null
  })
  /** The cell after the last one in the section a heading cell starts. */
  const sectionEnd = (index: number) => {
    const level = headings[index]!.level
    for (let j = index + 1; j < cells.length; j++) {
      if (headings[j] && headings[j]!.level <= level) return j
    }
    return cells.length
  }

  // ---------- view state ----------
  const collapsed = new Set<number>() // cells drawn as their header only
  const outputsHidden = new Set<number>()
  const folded = new Set<number>() // heading cells whose section is hidden
  const flipped = new Set<string>() // `${cell}:${fold}`: <details> opened or closed from how the notebook has it
  let blocks: CellBlock[] = []
  let blockWidth = -1
  // The size of the last frame, when it last changed, and how long the last layout of every cell
  // took. While the terminal is being resized, a notebook that is slow to lay out keeps its old
  // layout until the size has stayed the same for RESIZE_MS.
  let frameSize = ""
  let frameSizeSince = 0
  let layoutCost = 0
  let stale = false // the layout is for another width: a new one is waiting for the resize to end
  const RESIZE_MS = 120
  let offset = 0
  // The cell last jumped to, which stays current even when the view can't scroll it to the top.
  let pinned: number | null = null
  let viewRows = 1
  let crops = new Map<string, Image>()
  // Kitty mode: the images the terminal holds, by id, and where each is placed now.
  const sent = new Set<number>()
  let placed = new Map<number, string>()
  // Set by refreshImages: place every visible image again on the next frame.
  let replace = false
  // The screen size of the last frame, and when it last changed. The terminal's screen is cleared
  // just after the app starts and after a resize, which in Rex deletes the images themselves, not
  // only their placements: images wait for that clear. The app reports it (screenCleared) as it's
  // written; SETTLE_MS is the most they wait when none comes.
  let screen = ""
  let screenSince = 0
  let awaitingClear = false
  const SETTLE_MS = 150
  const imageIds = new Map<Picture, number>()
  const imageIdOf = (picture: Picture) => {
    let id = imageIds.get(picture)
    if (id === undefined) imageIds.set(picture, (id = 0x4e420000 + imageIds.size + 1))
    return id
  }

  let searching = false // the search field is open
  let query = ""
  let matches: Match[] = []
  // Where each cell's matches start in `matches`: its source's at cell * 2, its outputs' at
  // cell * 2 + 1, each ending where the next starts.
  let matchStarts = new Int32Array(cells.length * 2 + 1)
  let matchIndex = -1
  let showOutline = false
  let focusWanted: string | null = null

  // ---------- layout ----------

  // Cells are laid out on first use, at the current width, and kept until the width changes.
  let layoutFrame: Frame | null = null
  let markdown: ReturnType<typeof createMarkdown> | null = null
  const blockAt = (index: number) => (blocks[index] ??= layoutCell(layoutFrame!, blockWidth, index))

  function layoutCell(frame: Frame, width: number, index: number): CellBlock {
    const s = (input: StyleInput) => frame.styles.style(input)
    // Tables keep the open look of the DataFrame tables: a header rule and │ between columns.
    markdown ??= createMarkdown(frame.styles, frame.theme, { tables: { border: "open" } })
    const body = Math.max(10, width - 2) // after the "│ " rail
    const rail = (style: StyleInput) => ({ text: "│ ", style: s(style) })
    const cell = cells[index]
    {
      const source: Line[] = []
      const outputs: Line[] = []
      const images: ImageBlock[] = []
      const folds: Fold[] = []
      const plainBlock = (into: Line[], value: string, style: StyleInput, railStyle: StyleInput) => {
        for (const row of value.replace(/\n$/, "").split("\n")) {
          for (const piece of row === "" ? [""] : wrap(row, body)) {
            into.push([rail(railStyle), { text: piece, style: s(style) }])
          }
        }
      }

      if (cell.cell_type === "markdown") {
        const markdownLines = (text: string, columns: number) => markdown!.lines(inlineMath(inlineHtml(text)), columns)
        // Display math goes on its own line, centred; a <details> body is indented under its summary.
        const layoutBlocks = (parts: Block[], indent: string) => {
          const columns = Math.max(10, body - indent.length)
          const push = (line: Line) =>
            source.push(indent && line.length ? [rail(accent.markdown), { text: indent, style: s(plain) }, ...line] : [rail(accent.markdown), ...line])
          for (const block of parts) {
            if (source.length) push([])
            if (block.kind === "markdown") markdownLines(block.text, columns).forEach(push)
            else if (block.kind === "math") {
              for (const piece of block.lines.flatMap((line) => wrap(line, columns))) {
                const pad = " ".repeat(Math.max(0, Math.floor((columns - widthOf(piece)) / 2)))
                push([{ text: pad + piece, style: s(plain) }])
              }
            } else {
              const fold: Fold = { row: source.length, end: 0, open: block.open }
              folds.push(fold)
              const title = markdownLines(block.summary, columns - 2)[0] ?? []
              push([{ text: "▸ ", style: s(accent.markdown) }, ...title.map((span) => ({ text: span.text, style: s({ bold: true }) }))])
              layoutBlocks(block.blocks, indent + "  ")
              fold.end = source.length
            }
          }
        }
        layoutBlocks(splitBlocks(sourceOf(cell)), "")
      } else if (cell.cell_type === "raw") {
        plainBlock(source, sourceOf(cell), accent.muted, accent.muted)
      } else {
        for (const tokens of highlight(sourceOf(cell))) {
          let row: Line = [rail(accent.code)]
          let used = 0
          for (const [value, kind] of tokens) {
            let rest = value
            while (rest) {
              let piece = truncate(rest, body - used, "")
              if (!piece) {
                // A wide character that doesn't fit the columns left goes whole onto the next row.
                if (used > 0) {
                  source.push(row)
                  row = [rail(accent.code)]
                  used = 0
                  continue
                }
                piece = String.fromCodePoint(rest.codePointAt(0)!)
              }
              row.push({ text: piece, style: s(syntax[kind]) })
              used += widthOf(piece)
              rest = rest.slice(piece.length)
              if (used >= body && rest) {
                source.push(row)
                row = [rail(accent.code)]
                used = 0
              }
            }
          }
          source.push(row)
        }
        for (const output of cell.outputs ?? []) {
          if (output.output_type === "stream") {
            plainBlock(outputs, overwritten(stripAnsi(joined(output.text))), output.name === "stderr" ? accent.stderr : plain, accent.muted)
            continue
          }
          if (output.output_type === "error") {
            outputs.push([
              rail(accent.error),
              { text: [output.ename, output.evalue].filter((part) => typeof part === "string" && part).join(": ") || "Error", style: s(accent.errorName) },
            ])
            plainBlock(outputs, stripAnsi((Array.isArray(output.traceback) ? output.traceback : []).filter((line) => typeof line === "string").join("\n")), accent.error, accent.error)
            continue
          }
          if (output.output_type === "execute_result") {
            outputs.push([{ text: `  Out[${count(output.execution_count)}]:`, style: s(accent.out) }])
          }
          const image = pictureOf(output)
          const table = output.data?.["text/html"] ? parseTable(joined(output.data["text/html"])) : null
          if (image) {
            // A terminal cell is about twice as tall as it is wide.
            let columns = Math.max(1, Math.min(body, Math.round(image.width / 8)))
            let rows = Math.max(1, Math.round((columns * image.height) / image.width / 2))
            if (rows > 28) {
              rows = 28
              columns = Math.max(1, Math.round((rows * 2 * image.width) / image.height))
            }
            images.push({ start: outputs.length, rows, columns, source: image, key: `${index}:${images.length}` })
            for (let i = 0; i < rows; i++) outputs.push([rail(accent.out)])
          } else if (output.data?.["image/png"]) {
            plainBlock(outputs, "[image/png that nbview could not decode]", accent.muted, accent.out)
          } else if (table) {
            for (const line of tableLines(table.header, table.body, body)) {
              outputs.push([rail(accent.out), ...line.map((span) => ({ text: span.text, style: s(span.style) }))])
            }
            if (table.after) plainBlock(outputs, table.after, accent.muted, accent.out)
          } else {
            plainBlock(outputs, overwritten(stripAnsi(joined(output.data?.["text/plain"]))), plain, accent.out)
          }
        }
      }
      return { source, outputs, images, outputCount: cell.outputs?.length ?? 0, folds }
    }
  }

  /** A table as rows of [text, style] spans, its columns fitted into `width`. */
  function tableLines(header: string[][], rows: string[][], width: number) {
    const all = [...header, ...rows]
    const count = all.reduce((most, row) => Math.max(most, row.length), 0)
    const widths = Array.from({ length: count }, (_, c) => Math.min(24, all.reduce((most, row) => Math.max(most, widthOf(row[c] ?? "")), 1)))
    // Keep the columns that fit; the rest become one "…" column.
    let shown = 0
    let used = 0
    while (shown < count && used + widths[shown] + 3 <= width - 4) used += widths[shown++] + 3
    const clipped = shown < count
    const numeric = (value: string) => /^-?[\d.,]+(e[+-]?\d+)?%?$/i.test(value)
    const cellText = (value: string, c: number) => {
      const fitted = truncate(value, widths[c])
      const pad = " ".repeat(widths[c] - widthOf(fitted))
      return numeric(value) ? pad + fitted : fitted + pad
    }
    const render = (row: string[], style: StyleInput) => {
      const parts = row.slice(0, shown).map((value, c) => cellText(value, c))
      while (parts.length < shown) parts.push(" ".repeat(widths[parts.length]))
      return [
        { text: parts.join(" │ ") + (clipped ? " │ …" : ""), style },
      ]
    }
    const rule = [{ text: widths.slice(0, shown).map((w) => "─".repeat(w)).join("─┼─") + (clipped ? "─┼──" : ""), style: accent.muted }]
    const lines: { text: string; style: StyleInput }[][] = []
    for (const row of header) lines.push(render(row, accent.tableHead))
    if (header.length) lines.push(rule)
    for (const row of rows) lines.push(render(row, plain))
    return lines
  }

  // ---------- assembling what's shown ----------

  interface Shown {
    lines: Line[]
    cellRow: Map<number, number> // cell → its header row (visible cells only)
    partRow: Map<string, number> // `${cell}:${part}` → first row of that part
    headerRows: Map<number, number> // header row → cell
    images: ImageBlock[] // with absolute starts
    // Cells with <details>: each source row's row within the shown source, or -1 inside a closed one.
    sourceRows: Map<number, number[]>
    folds: { cell: number; fold: number; row: number }[] // each shown summary and its row
  }
  let shown: Shown = {
    lines: [],
    cellRow: new Map(),
    partRow: new Map(),
    headerRows: new Map(),
    images: [],
    sourceRows: new Map(),
    folds: [],
  }

  const isOpen = (cell: number, fold: number) => blockAt(cell).folds[fold].open !== flipped.has(`${cell}:${fold}`)
  function setOpen(cell: number, fold: number, open: boolean) {
    const key = `${cell}:${fold}`
    if (open === blockAt(cell).folds[fold].open) flipped.delete(key)
    else flipped.add(key)
  }
  /** Opens every <details> around a source row, so it shows. */
  function openAround(cell: number, row: number) {
    blockAt(cell).folds.forEach((fold, i) => {
      if (fold.row < row && row < fold.end) setOpen(cell, i, true)
    })
  }
  /** A part's row as a row of the shown lines, or -1 when it isn't shown. */
  function shownRow(cell: number, part: Part, row: number) {
    const start = shown.partRow.get(`${cell}:${part}`)
    if (start === undefined) return -1
    const map = part === "source" ? shown.sourceRows.get(cell) : undefined
    const at = map ? map[row] : row
    return at === -1 ? -1 : start + at
  }

  const hidden = (index: number) => {
    for (const h of folded) if (h < index && index < sectionEnd(h)) return true
    return false
  }

  function summary(index: number) {
    const first = sourceOf(cells[index]).split("\n").find((line) => line.trim()) ?? ""
    return cells[index].cell_type === "markdown" ? first.replace(/^#+\s*/, "").trim() : first.trim()
  }

  function assemble(frame: Frame, limit = maxRows) {
    const s = (input: StyleInput) => frame.styles.style(input)
    const lines: Line[] = []
    const cellRow = new Map<number, number>()
    const partRow = new Map<string, number>()
    const headerRows = new Map<number, number>()
    const images: ImageBlock[] = []
    const sourceRows = new Map<number, number[]>()
    const foldRows: Shown["folds"] = []
    cells.forEach((cell, index) => {
      if (hidden(index) || lines.length >= limit) return
      const block = blockAt(index)
      const isCollapsed = collapsed.has(index) || folded.has(index)
      const label =
        cell.cell_type === "code" ? `In [${count(cell.execution_count)}]` : cell.cell_type === "markdown" ? "markdown" : "raw"
      const style = cell.cell_type === "code" ? accent.code : accent.markdown
      const header: Line = [{ text: `${isCollapsed ? "▸" : "▾"} [${index + 1}] ${label}`, style: s(style) }]
      if (folded.has(index)) {
        const count = sectionEnd(index) - index - 1
        header.push({ text: `  ${headings[index]!.title}`, style: s({ bold: true }) })
        header.push({ text: `  ⋯ ${count} cell${count === 1 ? "" : "s"} folded`, style: s(accent.muted) })
      } else if (isCollapsed) {
        header.push({ text: `  ${summary(index)}`, style: s(accent.muted) })
        header.push({ text: `  ⋯ ${block.source.length} line${block.source.length === 1 ? "" : "s"}`, style: s(accent.muted) })
      }
      // A rule from the header to the edge, so each cell's start shows.
      const used = header.reduce((sum, span) => sum + widthOf(span.text), 0)
      if (blockWidth - used > 2) header.push({ text: " " + "─".repeat(blockWidth - used - 1), style: s(accent.muted) })
      cellRow.set(index, lines.length)
      headerRows.set(lines.length, index)
      lines.push(header)
      if (!isCollapsed) {
        partRow.set(`${index}:source`, lines.length)
        if (block.folds.length) {
          // Leave out the bodies of closed <details>; an open one's summary shows ▾.
          const start = lines.length
          const map: number[] = []
          const open = block.folds.map((_, i) => isOpen(index, i))
          block.source.forEach((line, row) => {
            if (block.folds.some((fold, i) => !open[i] && fold.row < row && row < fold.end)) {
              map.push(-1)
              return
            }
            map.push(lines.length - start)
            const fold = block.folds.findIndex((f) => f.row === row)
            if (fold === -1) return void lines.push(line)
            foldRows.push({ cell: index, fold, row: lines.length })
            const at = line.findIndex((span) => span.text === "▸ ")
            lines.push(open[fold] ? line.map((span, i) => (i === at ? { ...span, text: "▾ " } : span)) : line)
          })
          sourceRows.set(index, map)
        } else append(lines, block.source)
        if (block.outputs.length && outputsHidden.has(index)) {
          lines.push([
            { text: "│ ", style: s(accent.out) },
            { text: `⋯ ${block.outputCount} output${block.outputCount === 1 ? "" : "s"} hidden (o to show)`, style: s(accent.muted) },
          ])
        } else if (block.outputs.length) {
          partRow.set(`${index}:outputs`, lines.length)
          for (const image of block.images) images.push({ ...image, start: lines.length + image.start })
          append(lines, block.outputs)
        }
      }
      lines.push([])
    })
    shown = { lines, cellRow, partRow, headerRows, images, sourceRows, folds: foldRows }
  }

  // ---------- navigation ----------

  const maxOffset = () => Math.max(0, shown.lines.length - viewRows)
  const clamp = (row: number) => Math.max(0, Math.min(row, maxOffset()))

  /** The cell whose header is at or above the top row. */
  function currentCell() {
    if (pinned !== null && shown.cellRow.has(pinned)) return pinned
    let cell = 0
    for (const [row, index] of shown.headerRows) if (row <= offset) cell = index
    return cell
  }

  /** The rows a shown cell takes, from its header to the next cell's. */
  function cellRows(cell: number) {
    const top = shown.cellRow.get(cell)
    if (top === undefined) return 1
    for (const row of shown.headerRows.keys()) if (row > top) return row - top
    return Math.max(1, shown.lines.length - top)
  }

  function visibleCells() {
    return [...shown.cellRow.keys()]
  }

  function jumpCell(direction: 1 | -1) {
    const list = visibleCells()
    const here = list.indexOf(currentCell())
    const top = shown.cellRow.get(list[here])!
    const target = direction === 1 ? list[Math.min(here + 1, list.length - 1)] : list[offset > top ? here : Math.max(0, here - 1)]
    offset = clamp(shown.cellRow.get(target)!)
    pinned = target
  }

  /** Unfolds whatever hides a cell and redraws the shown lines. */
  function reveal(frame: Frame, index: number, part?: Part) {
    for (const h of [...folded]) if (h < index && index < sectionEnd(h)) folded.delete(h)
    if (part) {
      collapsed.delete(index)
      folded.delete(index)
      if (part === "outputs") outputsHidden.delete(index)
    }
    assemble(frame)
  }

  function goToCell(frame: Frame, index: number) {
    reveal(frame, index)
    offset = clamp(shown.cellRow.get(index) ?? 0)
    pinned = index
  }

  /** Keeps the current cell at the top after the shown lines change. */
  function keepCell(frame: Frame, cell: number, change: () => void) {
    change()
    assemble(frame)
    offset = clamp(shown.cellRow.get(cell) ?? offset)
    pinned = cell
  }

  // ---------- search ----------

  function runSearch() {
    matches = []
    matchStarts = new Int32Array(cells.length * 2 + 1)
    matchIndex = -1
    const needle = query.toLowerCase()
    if (!needle) return
    cells.forEach((_, cell) => {
      const block = blockAt(cell)
      for (const part of ["source", "outputs"] as const) {
        matchStarts[cell * 2 + (part === "source" ? 0 : 1)] = matches.length
        block[part].forEach((line, row) => {
          const hay = lineText(line).toLowerCase()
          for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
            matches.push({ cell, part, row, column: at, length: needle.length })
          }
        })
      }
    })
    matchStarts[cells.length * 2] = matches.length
  }

  function showMatch(frame: Frame, index: number) {
    if (!matches.length) return
    matchIndex = (index + matches.length) % matches.length
    const match = matches[matchIndex]
    if (match.part === "source") openAround(match.cell, match.row)
    reveal(frame, match.cell, match.part)
    const row = Math.max(0, shownRow(match.cell, match.part, match.row))
    // Leave the match a third of the way down unless it's already in view.
    if (row < offset || row >= offset + viewRows) offset = clamp(row - Math.floor(viewRows / 3))
    pinned = match.cell
  }

  /** The first match at or after the top row, so typing doesn't jump backwards. */
  function firstMatchFromHere(frame: Frame) {
    const from = currentCell()
    const index = matches.findIndex((m) => m.cell >= from)
    showMatch(frame, index === -1 ? 0 : index)
  }

  /** Highlights the matches in view. Only the cells in view are looked at, so any number of matches draws as fast. */
  function drawMatches(frame: Frame, rect: Rect, from: number) {
    if (!matches.length) return
    const to = from + rect.rows
    const draw = (i: number, row: number) => {
      const match = matches[i]
      const value = lineText(shown.lines[row])
      const x = rect.x + widthOf(value.slice(0, match.column))
      text(frame, x, rect.y + row - from, value.slice(match.column, match.column + match.length), i === matchIndex ? accent.matchCurrent : accent.match, rect)
    }
    for (const [cell, headerRow] of shown.cellRow) {
      if (headerRow >= to) break
      for (const part of ["source", "outputs"] as const) {
        const group = cell * 2 + (part === "source" ? 0 : 1)
        let i = matchStarts[group]
        const end = matchStarts[group + 1]
        const start = shown.partRow.get(`${cell}:${part}`)
        if (i === end || start === undefined || start >= to || start + blocks[cell][part].length <= from) continue
        if (part === "source" && shown.sourceRows.has(cell)) {
          // Rows inside closed <details> aren't shown: ask for each.
          for (; i < end; i++) {
            const row = shownRow(cell, part, matches[i].row)
            if (row >= from && row < to) draw(i, row)
          }
          continue
        }
        // The part's rows are shown one after another, and its matches are in row order: find the first in view.
        let high = end
        while (i < high) {
          const middle = (i + high) >> 1
          if (start + matches[middle].row < from) i = middle + 1
          else high = middle
        }
        for (; i < end && start + matches[i].row < to; i++) draw(i, start + matches[i].row)
      }
    }
  }

  // ---------- images ----------

  /** Kitty commands as bytes, for frame.graphicsOut, which tui writes just before the frame's cells. */
  const kittyOut = (frame: Frame, command: string) => frame.graphicsOut.push(Buffer.from(command, "latin1"))

  /**
   * Kitty mode: sends each image once, as its PNG, and places the visible part of each at its cells,
   * cropped to the rows in view. A placement is moved or removed only when it changes.
   */
  function placeImages(frame: Frame, rect: Rect, from: number) {
    const size = `${frame.rect.columns}x${frame.rect.rows}`
    if (size !== screen) {
      screen = size
      screenSince = frame.time
      awaitingClear = true
      sent.clear()
      placed = new Map()
    }
    if (awaitingClear && frame.time - screenSince < SETTLE_MS) {
      // Just started or resized: the clear is still to come. Look again next frame.
      frame.animate()
      return
    }
    awaitingClear = false
    const next = new Map<number, string>()
    for (const block of shown.images) {
      const top = Math.max(block.start, from)
      const bottom = Math.min(block.start + block.rows, from + rect.rows)
      if (top >= bottom) continue
      const picture = block.source
      const id = imageIdOf(picture)
      if (!sent.has(id)) {
        // The PNG as it is, base64 in chunks of 4096: the terminal decodes it.
        const data = Buffer.from(picture.bytes).toString("base64")
        for (let at = 0; at < data.length; at += 4096) {
          const more = at + 4096 < data.length ? 1 : 0
          const head = at === 0 ? `a=t,f=100,t=d,i=${id},q=2,` : ""
          kittyOut(frame, `\x1b_G${head}m=${more};${data.slice(at, at + 4096)}\x1b\\`)
        }
        sent.add(id)
      }
      // The image rows in view, as a source rectangle in its pixels.
      const a = top - block.start
      const b = bottom - block.start
      const y0 = Math.floor((a * picture.height) / block.rows)
      const y1 = Math.max(y0 + 1, Math.floor((b * picture.height) / block.rows))
      const x = rect.x + 2
      const y = rect.y + (top - from)
      const placement = `${x},${y},${block.columns},${b - a},${y0},${y1}`
      next.set(id, placement)
      if (replace || placed.get(id) !== placement) {
        kittyOut(
          frame,
          `\x1b7\x1b[${y + 1};${x + 1}H\x1b_Ga=p,i=${id},p=1,x=0,y=${y0},w=${picture.width},h=${y1 - y0},c=${block.columns},r=${b - a},C=1,q=2\x1b\\\x1b8`,
        )
      }
    }
    // Images scrolled out of view, or out of a collapsed cell: remove their placement, keep the data.
    for (const id of placed.keys()) if (!next.has(id)) kittyOut(frame, `\x1b_Ga=d,d=i,i=${id},q=2\x1b\\`)
    placed = next
    replace = false
  }

  /**
   * Kitty mode: places the visible images again on the next frame, and says whether there are any.
   * Rex drops placements made while their tab is hidden, so the app calls this every second.
   */
  function refreshImages() {
    if (images !== "kitty" || !placed.size) return false
    replace = true
    return true
  }

  /**
   * Kitty mode: the app saw the screen cleared. Images that waited for it go out on the next frame;
   * says whether one should be drawn.
   */
  function screenCleared() {
    if (images !== "kitty" || !awaitingClear) return false
    awaitingClear = false
    return true
  }

  /** Kitty mode: what frees every image nbview sent, to write as it quits. */
  function releaseImages() {
    return [...sent].map((id) => `\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`).join("")
  }

  function drawImages(frame: Frame, rect: Rect, from: number) {
    // Plots laid out for another width may not fit this one: they wait for the new layout.
    if (stale) return
    if (images === "kitty") return placeImages(frame, rect, from)
    const next = new Map<string, Image>()
    for (const block of shown.images) {
      const top = Math.max(block.start, from)
      const bottom = Math.min(block.start + block.rows, from + rect.rows)
      if (top >= bottom) continue
      const a = top - block.start
      const b = bottom - block.start
      const key = `${block.key}:${a}:${b}`
      let image = crops.get(key)
      if (!image) {
        const full = block.source.decoded === undefined ? (block.source.decoded = decodePng(block.source.bytes)) : block.source.decoded
        if (!full) continue
        // Only the rows in view: a cropped copy, so a partly scrolled plot keeps its scale.
        const { width, height, pixels } = full
        const y0 = Math.floor((a * height) / block.rows)
        const y1 = Math.max(y0 + 1, Math.floor((b * height) / block.rows))
        image = createImage(pixels.slice(y0 * width * 4, y1 * width * 4), width, y1 - y0)
      }
      next.set(key, image)
      drawImage(frame, { x: rect.x + 2, y: rect.y + (top - from), columns: block.columns, rows: b - a }, image)
    }
    for (const [key, image] of crops) if (!next.has(key)) freeImage(frame, image)
    crops = next
  }

  // ---------- drawing ----------

  const outlineItems = headings.flatMap((heading, index) =>
    heading ? [{ value: String(index), label: `${"  ".repeat(heading.level - 1)}${heading.title}` }] : [],
  )

  function view(frame: Frame) {
    paint(frame, frame.rect, plain)
    const [header, main, status] = split(frame.rect, "rows", [1, -1, 1])
    let [outlineRect, body] = [null as Rect | null, main]
    if (showOutline && outlineItems.length) {
      ;[outlineRect, body] = split(main, "columns", [Math.min(36, Math.floor(main.columns / 3)), -1], 1)
    }
    const page: Rect = {
      x: body.x + 2,
      y: body.y + 1,
      columns: Math.max(20, body.columns - 4),
      rows: Math.max(1, body.rows - 1),
    }
    const width = Math.min(page.columns - 1, 120)
    const rowsBefore = viewRows
    viewRows = page.rows
    const size = `${frame.rect.columns}x${frame.rect.rows}`
    if (size !== frameSize) {
      frameSize = size
      frameSizeSince = frame.time
    }
    // Mid-resize, a notebook that takes long to lay out waits until the size stops changing.
    stale = blockWidth !== width && blockWidth !== -1 && layoutCost > slowLayout && frame.time - frameSizeSince < RESIZE_MS
    if (stale) frame.animate()
    else if (blockWidth !== width) {
      const began = Date.now()
      // A new layout moves every image: take down the old placements (kitty mode).
      for (const id of placed.keys()) frame.graphicsOut.push(Buffer.from(`\x1b_Ga=d,d=i,i=${id},q=2\x1b\\`, "latin1"))
      placed = new Map()
      // Where the view is: how far into its cell, and whether the current match shows.
      const cell = blocks.length ? currentCell() : 0
      const into = blocks.length ? Math.max(0, offset - (shown.cellRow.get(cell) ?? 0)) / cellRows(cell) : 0
      const matchRow = () => (matches[matchIndex] ? shownRow(matches[matchIndex].cell, matches[matchIndex].part, matches[matchIndex].row) : -1)
      const matchShown = blocks.length > 0 && matchRow() >= offset && matchRow() < offset + rowsBefore
      blocks = []
      layoutFrame = frame
      blockWidth = width
      assemble(frame)
      // The same search at the new width: stay on the match that was current.
      const current = matchIndex
      runSearch()
      matchIndex = Math.min(current, matches.length - 1)
      // The same place in the new layout: as far into the cell, with the match still in view.
      offset = (shown.cellRow.get(cell) ?? 0) + Math.min(cellRows(cell) - 1, Math.round(into * cellRows(cell)))
      const row = matchShown ? matchRow() : -1
      if (row !== -1 && (row < offset || row >= offset + viewRows)) offset = Math.max(0, row - Math.floor(viewRows / 3))
      layoutCost = Date.now() - began
    }
    offset = clamp(offset)

    // Header bar.
    paint(frame, header, bar)
    const title = ` ${name} `
    text(frame, 1, header.y, title, mergeStyles(bar, { bold: true }))
    text(frame, 1 + widthOf(title), header.y, `· ${cells.length} cells · ${language}`, mergeStyles(bar, accent.muted))

    // The search field comes first, so it takes the focus when it opens.
    const [statusLeft] = split(status, "columns", [-1])
    if (searching) {
      paint(frame, status, bar)
      text(frame, 0, status.y, " / ", mergeStyles(bar, accent.out))
      Input.Root(
        frame,
        {
          id: "search",
          label: "Search",
          value: query,
          placeholder: "search the notebook",
          onValueChange: (value) => {
            query = value
            runSearch()
            firstMatchFromHere(frame)
          },
          onSubmit: () => {
            searching = false
            focusWanted = "notebook"
            frame.redraw()
          },
        },
        (root) => Input.Field(root, { x: 3, y: status.y, columns: Math.max(10, status.columns - 24), rows: 1 }),
      )
    }

    // Outline panel.
    if (outlineRect) {
      paint(frame, outlineRect, bar)
      text(frame, outlineRect.x + 1, outlineRect.y, "Outline", mergeStyles(bar, { bold: true }))
      const current = currentCell()
      let section = outlineItems[0].value
      for (const item of outlineItems) if (Number(item.value) <= current) section = item.value
      Listbox.Root(
        frame,
        {
          id: "outline",
          label: "Outline",
          items: outlineItems,
          value: section,
          onValueChange: (value) => {
            goToCell(frame, Number(value))
            focusWanted = "notebook"
          },
        },
        (root) => Listbox.Content(root, { ...outlineRect!, y: outlineRect!.y + 2, rows: outlineRect!.rows - 2 }),
      )
    }

    // The notebook.
    ScrollArea.Root(
      frame,
      {
        id: "notebook",
        label: "Notebook",
        total: shown.lines.length,
        offset,
        onOffsetChange: (value, details) => {
          if (details.reason !== "follow") pinned = null
          offset = value
        },
      },
      (root) =>
        ScrollArea.Viewport(root, { ...page, columns: width + 1 }, (viewport) => {
          const from = viewport.api.offset()
          drawLines(frame, viewport.rect, shown.lines, from)
          // The current cell's header, highlighted.
          const row = shown.cellRow.get(currentCell())
          if (row !== undefined && row >= from && row < from + viewport.rect.rows) {
            const y = viewport.rect.y + row - from
            paint(frame, { x: viewport.rect.x, y, columns: viewport.rect.columns, rows: 1 }, accent.current)
            text(frame, viewport.rect.x, y, lineText(shown.lines[row]), accent.current, viewport.rect)
          }
          drawMatches(frame, viewport.rect, from)
          drawImages(frame, viewport.rect, from)
        }),
    )

    if (focusWanted) {
      frame.focus(focusWanted)
      focusWanted = null
    }

    // Status bar.
    if (!searching) {
      paint(frame, status, bar)
      const percent = Math.round((offset / Math.max(1, maxOffset())) * 100)
      let left = ` cell ${currentCell() + 1}/${cells.length} · ${percent}%`
      if (query) left += matches.length ? ` · "${query}" ${matchIndex + 1}/${matches.length}` : ` · "${query}" no matches`
      text(frame, statusLeft.x, status.y, left, bar)
      const hint = "/ search · n/N match · ]/[ cell · c collapse · o outputs · e details · C/O/E all · t outline · q quit "
      if (status.columns - widthOf(hint) > widthOf(left) + 2) {
        text(frame, status.columns - widthOf(hint), status.y, hint, mergeStyles(bar, accent.muted))
      }
    } else {
      const count = query ? (matches.length ? `${matchIndex + 1}/${matches.length}` : "no matches") : ""
      text(frame, status.columns - widthOf(count) - 1, status.y, count, mergeStyles(bar, accent.muted))
    }
  }

  /**
   * The notebook laid out `width` columns wide, for printing: its rows of styled spans (style ids
   * from `frame.styles`), and its images with the rows they take.
   */
  function printable(frame: Frame, width: number) {
    blocks = []
    layoutFrame = frame
    blockWidth = Math.max(20, width)
    assemble(frame)
    return { lines: shown.lines, images: shown.images }
  }

  // ---------- keys ----------

  function keys(key: Key, frame: Frame): boolean {
    if (matchesShortcut(key, "escape")) {
      if (searching) {
        searching = false
        query = ""
        runSearch()
        focusWanted = "notebook"
      } else if (frame.focused.startsWith("outline")) {
        focusWanted = "notebook"
      } else if (query) {
        query = ""
        runSearch()
      } else return false
      frame.redraw()
      return true
    }
    if (searching) return false
    if (matchesShortcut(key, "enter")) {
      toggleCell(frame)
      frame.redraw()
      return true
    }
    if (key.name !== "char" || key.ctrl || key.alt) return false
    const cell = currentCell()
    switch (key.text) {
      case "q":
        onQuit()
        return true
      case "/":
        searching = true
        focusWanted = "search"
        break
      case "n":
        if (query) showMatch(frame, matchIndex + 1)
        else jumpCell(1)
        break
      case "N":
        if (query) showMatch(frame, matchIndex - 1)
        else jumpCell(-1)
        break
      case "]":
        jumpCell(1)
        break
      case "[":
      case "p":
        jumpCell(-1)
        break
      case "c":
        toggleCell(frame)
        break
      case "o":
        keepCell(frame, cell, () => {
          if (outputsHidden.has(cell)) outputsHidden.delete(cell)
          else outputsHidden.add(cell)
        })
        break
      case "C": {
        // Collapse every cell, or expand them all when they're all collapsed.
        const all = cells.every((_, i) => collapsed.has(i))
        keepCell(frame, cell, () => {
          folded.clear()
          cells.forEach((_, i) => (all ? collapsed.delete(i) : collapsed.add(i)))
        })
        break
      }
      case "O": {
        const withOutputs = cells.flatMap((_, i) => (blockAt(i).outputs.length ? [i] : []))
        const all = withOutputs.every((i) => outputsHidden.has(i))
        keepCell(frame, cell, () => withOutputs.forEach((i) => (all ? outputsHidden.delete(i) : outputsHidden.add(i))))
        break
      }
      case "e": {
        // The first closed <details> in view opens; when all in view are open, they close.
        const inView = shown.folds.filter((f) => f.row >= offset && f.row < offset + viewRows)
        const closed = inView.find((f) => !isOpen(f.cell, f.fold))
        if (closed) setOpen(closed.cell, closed.fold, true)
        else inView.forEach((f) => setOpen(f.cell, f.fold, false))
        assemble(frame)
        break
      }
      case "E": {
        // Opens every <details> in the notebook, or closes them all when they're all open.
        const all = cells.flatMap((_, cell) => blockAt(cell).folds.map((_, fold) => ({ cell, fold })))
        const open = all.some((f) => !isOpen(f.cell, f.fold))
        keepCell(frame, cell, () => all.forEach((f) => setOpen(f.cell, f.fold, open)))
        break
      }
      case "t":
        showOutline = !showOutline
        focusWanted = showOutline && outlineItems.length ? "outline" : "notebook"
        break
      case "g":
        offset = 0
        pinned = null
        break
      case "G":
        offset = maxOffset()
        pinned = null
        break
      case "j":
        offset = clamp(offset + 1)
        pinned = null
        break
      case "k":
        offset = clamp(offset - 1)
        pinned = null
        break
      default:
        return false
    }
    frame.redraw()
    return true
  }

  /** Enter or c: a heading cell folds its section; any other cell collapses to its header. */
  function toggleCell(frame: Frame) {
    const cell = currentCell()
    keepCell(frame, cell, () => {
      if (headings[cell] && sectionEnd(cell) > cell + 1) {
        if (folded.has(cell)) folded.delete(cell)
        else folded.add(cell)
      } else if (collapsed.has(cell)) collapsed.delete(cell)
      else collapsed.add(cell)
    })
  }

  return {
    view,
    keys,
    printable,
    releaseImages,
    refreshImages,
    screenCleared,
    state: () => ({ offset, query, matches: matches.length, matchIndex, searching, total: shown.lines.length }),
  }
}
