// nbview: read a Jupyter notebook in the terminal.
//   node app.ts notebook.ipynb                     the viewer
//   node app.ts --print [--width N] notebook.ipynb  the whole notebook as ANSI text (for previews)
import { readFileSync } from "node:fs"
import { basename } from "node:path"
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
  process.stdout.write(printNotebook(notebook, basename(path), width, rows))
} else {
  const viewer = createViewer(notebook, basename(path), () => app.exit(0))
  const app = runApp({ view: viewer.view, keys: viewer.keys })
  await app.done()
  process.exit(0)
}
