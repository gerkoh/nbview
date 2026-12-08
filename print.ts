// Renders a whole notebook as ANSI text, for previews: node app.ts --print [--width N] file.ipynb
import { createTestApp, type TestCell } from "tui"
import { createViewer, type Notebook } from "./viewer.ts"

function sgr(color: TestCell["fg"], ground: 38 | 48) {
  if (color === "default") return ""
  if (typeof color === "number") return `${ground};5;${color}`
  const hex = color.slice(1)
  return `${ground};2;${parseInt(hex.slice(0, 2), 16)};${parseInt(hex.slice(2, 4), 16)};${parseInt(hex.slice(4, 6), 16)}`
}

function codes(cell: TestCell) {
  const parts = ["0", sgr(cell.fg, 38), sgr(cell.bg, 48)]
  if (cell.bold) parts.push("1")
  if (cell.dim) parts.push("2")
  if (cell.italic) parts.push("3")
  if (cell.underline) parts.push("4")
  if (cell.inverse) parts.push("7")
  if (cell.strikethrough) parts.push("9")
  return `\x1b[${parts.filter(Boolean).join(";")}m`
}

export function printNotebook(notebook: Notebook, name: string, width: number, maxRows = Infinity): string {
  const viewer = createViewer(notebook, name, () => {}, { chrome: false })
  const app = createTestApp({ columns: width, rows: 1, view: viewer.view })
  const rows = Math.min(viewer.state().total, maxRows)
  app.resize(width, Math.max(1, rows))
  const out: string[] = []
  for (let y = 0; y < rows; y++) {
    let line = ""
    let last = ""
    // Stop at the last cell with something in it, so lines don't carry trailing blanks.
    let end = width - 1
    while (end >= 0) {
      const cell = app.cell(end, y)
      if (cell.text.trim() || cell.bg !== "default") break
      end--
    }
    for (let x = 0; x <= end; x++) {
      const cell = app.cell(x, y)
      if (cell.text === "") continue // right half of a wide character
      const code = codes(cell)
      if (code !== last) line += code
      last = code
      line += cell.text
    }
    out.push(line + "\x1b[0m")
  }
  return out.join("\n") + "\n"
}
