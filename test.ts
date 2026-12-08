// Headless checks: node test.ts
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { createTestApp } from "tui"
import { createViewer } from "./viewer.ts"

function open(file: string, columns = 90, rows = 30) {
  const viewer = createViewer(JSON.parse(readFileSync(file, "utf8")), "sample.ipynb", () => {})
  const app = createTestApp({ columns, rows, view: viewer.view, keys: viewer.keys })
  return { app, viewer, screen: () => app.screen().join("\n") }
}
let failures = 0
function check(name: string, run: () => void) {
  try {
    run()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures++
    console.log(`FAIL ${name}\n${(error as Error).message}`)
  }
}

check("renders a pandas table as columns", () => {
  const { screen } = open("fixtures/sample.ipynb")
  assert.match(screen(), /│\s+│ token\s+│ score │ attention_weight/)
  assert.match(screen(), /2 │ sat & slept │\s+12\.3 │\s+0\.375/)
  assert.match(screen(), /3 rows × 3 columns/)
})

check("c collapses the current cell and keeps its summary", () => {
  const { app, screen } = open("fixtures/sample.ipynb")
  app.press("]") // cell 2
  app.press("c")
  assert.match(screen(), /▸ \[2\] In \[1\]  import pandas as pd  ⋯ 2 lines/)
  assert.doesNotMatch(screen(), /hello attention\n/)
  app.press("c")
  assert.match(screen(), /▾ \[2\] In \[1\]/)
})

check("Enter on a heading folds its section", () => {
  const { app, screen } = open("fixtures/sample.ipynb")
  app.press("enter") // "# Intro" folds everything up to "# Appendix"
  assert.match(screen(), /▸ \[1\] markdown  Intro  ⋯ 6 cells folded/)
  assert.doesNotMatch(screen(), /Scaled dot-product/)
  assert.match(screen(), /\[8\] markdown/)
})

check("o hides one cell's outputs, O hides all", () => {
  const { app, screen } = open("fixtures/sample.ipynb")
  app.press("]")
  app.press("o")
  assert.match(screen(), /⋯ 1 output hidden/)
  app.press("o")
  app.press("O")
  assert.equal((screen().match(/output hidden/g) ?? []).length >= 3, true)
})

check("search counts matches, unfolds to show them, n/N cycle", () => {
  const { app, screen, viewer } = open("fixtures/sample.ipynb")
  app.press("enter") // fold Intro, hiding the attention cells
  app.press("/")
  app.type("attention")
  assert.equal(viewer.state().searching, true)
  app.press("enter")
  const state = viewer.state()
  assert.equal(state.searching, false)
  assert.ok(state.matches >= 4, `matches: ${state.matches}`)
  assert.match(screen(), /"attention" 1\/\d+/)
  app.press("n")
  app.press("n")
  app.press("n")
  assert.equal(viewer.state().matchIndex, 3)
  assert.match(screen(), /def attention/) // the folded section was opened
  app.press("N")
  assert.equal(viewer.state().matchIndex, 2)
  app.press("escape")
  assert.equal(viewer.state().query, "")
})

check("typing q in the search field searches instead of quitting", () => {
  let quit = false
  const viewer = createViewer(JSON.parse(readFileSync("fixtures/sample.ipynb", "utf8")), "s", () => (quit = true))
  const app = createTestApp({ columns: 90, rows: 30, view: viewer.view, keys: viewer.keys })
  app.press("/")
  app.type("q")
  assert.equal(quit, false)
  assert.equal(viewer.state().query, "q")
})

check("outline jumps to a heading", () => {
  const { app, screen, viewer } = open("fixtures/sample.ipynb", 100, 14)
  app.press("t")
  assert.match(screen(), /Outline/)
  app.press("end") // Appendix
  app.press("enter")
  assert.match(screen(), /cell 8\/9/)
  app.press("n") // focus is back on the notebook
  assert.ok(viewer.state().offset >= 0)
})

// A large real notebook with plots, when there's one beside this checkout.
const real = "../transformers/The_Annotated__Attention_is_All_You_Need__v1.ipynb"
if (existsSync(real)) check("real notebook: plot cell and 80x24", () => {
  const { app, screen } = open(real, 80, 24)
  for (let i = 0; i < 26; i++) app.press("]")
  assert.match(screen(), /\[27\] In/)
  assert.match(screen(), /[▀▄█]/)
})

if (failures) process.exit(1)
