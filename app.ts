// nbview: read a Jupyter notebook in the terminal.
//   node app.ts notebook.ipynb                     the viewer
//   node app.ts --print [--width N] notebook.ipynb  the whole notebook as ANSI text (for previews)
//   ... --print --out FILE                          writes FILE and FILE.idx, for the yazi preview
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { basename, dirname } from "node:path"
import { parseArgs } from "node:util"
import { runApp } from "tui"
import { printNotebook } from "./print.ts"
import { createViewer, type Notebook } from "./viewer.ts"

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    print: { type: "boolean" },
    width: { type: "string" },
    rows: { type: "string" },
    out: { type: "string" },
  },
})
const path = positionals[0]
if (!path) {
  console.error("usage: nbview [--print [--width N] [--rows N]] <notebook.ipynb>")
  process.exit(2)
}
const notebook = JSON.parse(readFileSync(path, "utf8")) as Notebook

if (values.print) {
  const width = Number(values.width ?? process.stdout.columns ?? 80)
  const rows = values.rows ? Number(values.rows) : Infinity
  const printed = printNotebook(notebook, basename(path), width, rows)
  if (typeof values.out === "string") writeCache(values.out, printed)
  else process.stdout.write(printed)
} else {
  const viewer = createViewer(notebook, basename(path), () => app.exit(0))
  const app = runApp({ view: viewer.view, keys: viewer.keys })
  await app.done()
  process.exit(0)
}

/**
 * Writes the printed notebook and an index beside it: the line count, then the byte offset of
 * every 100th line, so a previewer can seek straight to any row. Each file is renamed into
 * place, and the index last, so a reader that finds the index finds a whole cache.
 */
function writeCache(out: string, printed: string) {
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
  writeFileSync(temp, [lines, ...offsets].join("\n") + "\n")
  renameSync(temp, `${out}.idx`)
}
