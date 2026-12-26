// nbview: read a Jupyter notebook in the terminal.
//   node app.ts notebook.ipynb                     the viewer
//   node app.ts --print [--width N] notebook.ipynb  the whole notebook as ANSI text (for previews)
//   ... --print --out FILE                          writes FILE, FILE.idx and the plots, for the yazi preview
//   node app.ts --enlarge N --out OUT.png IN.png     a plot N times larger, for terminals that need it
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { basename, dirname } from "node:path"
import { parseArgs } from "node:util"
import { runApp } from "tui"
import { enlargePng } from "./png.ts"
import { type PrintedImage, printNotebookWithImages } from "./print.ts"
import { createViewer, imageModeOf, type Notebook } from "./viewer.ts"

const USAGE = `usage: nbview <notebook.ipynb>                                  the viewer
       nbview --print [--width N] [--rows N] <notebook.ipynb>   the notebook as ANSI text
       nbview --print [--width N] --out FILE <notebook.ipynb>   FILE, FILE.idx and the plots
       nbview --enlarge N --out OUT.png IN.png                  a plot N times larger`

/** Says what's wrong with the command line and exits. */
function usage(why?: string): never {
  if (why) console.error(`nbview: ${why}`)
  console.error(USAGE)
  process.exit(2)
}

function args() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        print: { type: "boolean" },
        width: { type: "string" },
        rows: { type: "string" },
        out: { type: "string" },
        enlarge: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    })
  } catch (error) {
    usage((error as Error).message.split(". To specify")[0])
  }
}
/** A count option's value: a whole number of at least 1, or `otherwise` when it isn't given. */
function countOf(name: string, value: unknown, otherwise: number) {
  if (typeof value !== "string") return otherwise
  const count = Number(value)
  if (!Number.isInteger(count) || count < 1) usage(`--${name} takes a whole number of 1 or more, not "${value}"`)
  return count
}

const { values, positionals } = args()
if (values.help) {
  console.log(USAGE)
  process.exit(0)
}
const path = positionals[0]
if (!path) usage()
if (typeof values.enlarge === "string") {
  // One plot, enlarged when the yazi preview first shows it: each pixel repeated N times each way.
  if (typeof values.out !== "string") usage("--enlarge needs --out OUT.png")
  const scale = Math.min(4, countOf("enlarge", values.enlarge, 1))
  const temp = `${values.out}.${process.pid}`
  try {
    writeFileSync(temp, enlargePng(readFileSync(path), scale))
    renameSync(temp, values.out)
  } catch (error) {
    console.error(`nbview: ${(error as Error).message}`)
    process.exit(1)
  }
  process.exit(0)
}
const notebook = readNotebook(path)

// With no terminal to draw on or to read keys from (a pipe, a file), the notebook is printed.
if (values.print || !process.stdout.isTTY || !process.stdin.isTTY) {
  const width = countOf("width", values.width, process.stdout.columns || 80)
  const rows = countOf("rows", values.rows, Infinity)
  const printed = printNotebookWithImages(notebook, basename(path), width, rows)
  if (typeof values.out === "string") writeCache(values.out, printed.text, printed.images)
  else {
    // A reader that stops early (`nbview … | head`) closes the pipe: that ends the print quietly.
    process.stdout.on("error", () => process.exit(0))
    process.stdout.write(printed.text)
  }
} else {
  const viewer = createViewer(notebook, basename(path), () => app.exit(0), { images: imageModeOf(process.env) })
  // Watches what's written for the screen clear (ESC [ 2 J), so images go out the moment it's done.
  const write = process.stdout.write.bind(process.stdout)
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: any[]) => {
    if (hasClear(chunk)) setImmediate(() => viewer.screenCleared() && app.redraw())
    return write(chunk, ...rest)
  }) as typeof process.stdout.write
  const app = runApp({ view: viewer.view, keys: viewer.keys })
  // Places visible images again each second: a terminal can drop them, as Rex does in a hidden tab.
  const refresh = setInterval(() => {
    if (viewer.refreshImages()) app.redraw()
  }, 1000)
  refresh.unref()
  await app.done()
  clearInterval(refresh)
  // Free the images the terminal holds for us (kitty mode).
  process.stdout.write(viewer.releaseImages())
  process.exit(0)
}

/**
 * Writes the printed notebook and an index beside it: the line count, then the byte offset of
 * every 100th line, so a previewer can seek straight to any row. Then, after a line "images", a
 * line "start rows columns" for each plot, whose PNG is FILE.img<n>.png, n from 0, so a previewer
 * can draw the real image over its half blocks. Each file is renamed into place, and the index
 * last, so a reader that finds the index finds a whole cache.
 */
function writeCache(out: string, printed: string, images: PrintedImage[]) {
  const data = Buffer.from(printed)
  const offsets: number[] = [0]
  let lines = 0
  for (let at = data.indexOf(10); at !== -1; at = data.indexOf(10, at + 1)) {
    lines++
    if (lines % 100 === 0) offsets.push(at + 1)
  }
  mkdirSync(dirname(out), { recursive: true })
  const temp = `${out}.${process.pid}`
  writeFileSync(temp, data)
  renameSync(temp, out)
  images.forEach((image, n) => {
    // The PNG as the notebook has it; the preview enlarges one only when it shows it.
    writeFileSync(temp, image.png)
    renameSync(temp, `${out}.img${n}.png`)
  })
  const placed = images.map((image) => `${image.start} ${image.rows} ${image.columns}`)
  const index = [String(lines), ...offsets.map(String), "images", ...placed]
  writeFileSync(temp, index.join("\n") + "\n")
  renameSync(temp, `${out}.idx`)
}

/** The notebook in a file; says what's wrong and exits when it can't be read as one. */
function readNotebook(file: string): Notebook {
  const fail = (why: string): never => {
    console.error(`nbview: ${file}: ${why}`)
    process.exit(1)
  }
  let parsed: any
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"))
  } catch (error) {
    fail(error instanceof SyntaxError ? "not a notebook (it isn't JSON)" : (error as Error).message)
  }
  if (Array.isArray(parsed?.worksheets)) fail("an nbformat 3 notebook, which nbview can't read; convert it with `jupyter nbconvert --to notebook`")
  if (!Array.isArray(parsed?.cells)) fail("not a notebook (it has no cells)")
  return { cells: parsed.cells, metadata: parsed.metadata }
}

/** Whether output holds ESC [ 2 J, which clears the screen. */
function hasClear(chunk: string | Uint8Array) {
  if (typeof chunk === "string") return chunk.includes("\x1b[2J")
  for (let i = 0; i + 3 < chunk.length; i++) {
    if (chunk[i] === 27 && chunk[i + 1] === 91 && chunk[i + 2] === 50 && chunk[i + 3] === 74) return true
  }
  return false
}
