// Headless checks: node test.ts
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createTestApp } from "tui"
import { createViewer } from "./viewer.ts"
import { decodePng, enlargePng } from "./png.ts"
import { printNotebookWithImages } from "./print.ts"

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

check("inline math shows as Unicode, in tables and paragraphs", () => {
  const { screen } = open("fixtures/markdown.ipynb", 100, 30)
  assert.match(screen(), /\n  │ B\s+│ batch size/)
  assert.match(screen(), /\n  │ d_model\s+│ width of every token vector/)
  assert.match(screen(), /\n  │ dₖ = dᵥ = d_model\/h\s+│ width of one head/)
  assert.match(screen(), /\n  │ \|p − q\|\s+│ distance/)
  assert.match(screen(), /Attention is softmax\(QKᵀ\/√dₖ\)V, with ϵ = 10⁻⁹\./)
  assert.doesNotMatch(screen(), /\$d_/)
})

check("display math sits on its own centred line", () => {
  const { app, screen } = open("fixtures/markdown.ipynb", 100, 40)
  app.press("]")
  const rows = screen().split("\n").map((line) => line.replace(/\s*┃$/, ""))
  const shown = rows.join("\n")
  const row = rows.find((line) => line.includes("Attention(Q, K, V) = softmax(QKᵀ/√dₖ)V"))!
  assert.ok(row, screen())
  const text = "Attention(Q, K, V) = softmax(QKᵀ/√dₖ)V"
  const left = row.indexOf(text) - 4 // the page starts 2 columns in, and the rail takes 2
  assert.equal(row.trim(), "│" + " ".repeat(left + 1) + text)
  assert.ok(Math.abs(left - Math.floor((93 - text.length) / 2)) <= 1, `starts at ${left}`)
  assert.match(shown, /The paper's equation:\n  │\n  │\s+Attention.*\n  │\n  │\s+a = b\n  │\s+c = d\n  │\n  │ and inline math after it, dₖ = 64\./)
  assert.match(shown, /\$\$ not math in code \$\$/)
  // Rows of an align environment, each on its own line.
  assert.match(shown, /\n  │\s+a = b\n  │\s+c = d\n/)
})

check("common HTML in markdown shows as its text", () => {
  const { screen } = open("fixtures/markdown.ipynb", 100, 70)
  const shown = screen()
  assert.match(shown, /image: Model architecture \(https:\/\/example\.com\/arch\.png\)/)
  assert.doesNotMatch(shown, /<img|<!--|note to self|<b>bold|<br>/)
  assert.match(shown, /\n  │ One\n  │ two, bold, italic, x = 1, H₂O, x², the paper \(https:\/\/arxiv\.org\/abs\/1706\.03762\)\./)
  assert.match(shown, /image: diagram \(attachment:fig\.png\)/)
  assert.match(shown, /x < y && y → z &bogus;/)
  assert.match(shown, /A <b>tag in code<\/b> stays\./)
})

check("details start closed; e opens the next one in view, E toggles all, search opens one", () => {
  const { app, screen, viewer } = open("fixtures/markdown.ipynb", 100, 70)
  const shown = () => screen().replace(/\s*┃$/gm, "")
  assert.match(shown(), /1\. Why scale by √dₖ\?/)
  assert.match(shown(), /\n  │ ▸ Answer\n  │\n  │ 2\. Why multiple heads\?\n  │\n  │ ▸ Answer\n/)
  assert.doesNotMatch(shown(), /saturates|subspace/)
  assert.match(shown(), /▾ Already open\n  │\n  │   Shown from the start\./)
  app.press("e")
  assert.match(shown(), /▾ Answer\n  │\n  │   Dot products grow with dₖ, which saturates the softmax\.\n/)
  assert.doesNotMatch(shown(), /subspace/)
  app.press("e")
  assert.match(shown(), /subspace/)
  app.press("e") // every one in view is open: e closes them
  assert.doesNotMatch(shown(), /saturates|subspace|Shown from the start/)
  app.press("E")
  assert.match(shown(), /saturates[\s\S]*subspace[\s\S]*Shown from the start/)
  app.press("E")
  assert.doesNotMatch(shown(), /saturates|subspace|Shown from the start/)
  app.press("/")
  app.type("subspace")
  app.press("enter")
  assert.match(shown(), /attends to a different subspace/)
  assert.equal(viewer.state().matches, 1)
})

check("print shows details closed, for the yazi preview", () => {
  const { text } = printNotebookWithImages(JSON.parse(readFileSync("fixtures/markdown.ipynb", "utf8")), "m", 100)
  const plain = text.replace(/\x1b\[[0-9;]*m/g, "")
  assert.match(plain, /▸ Answer/)
  assert.doesNotMatch(plain, /<details>|<summary>|saturates/)
})

check("dollar signs that aren't math stay as written", () => {
  const { screen } = open("fixtures/markdown.ipynb", 100, 30)
  assert.match(screen(), /Prices like \$5 and \$10 stay as written, so does \$x\$ in code, and \$y\$ escaped\./)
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

check("kitty mode: sends a PNG once, places it cropped, removes it when scrolled away", () => {
  if (!existsSync(real)) return
  const notebook = JSON.parse(readFileSync(real, "utf8"))
  const viewer = createViewer(notebook, "a.ipynb", () => {}, { images: "kitty" })
  const app = createTestApp({ columns: 90, rows: 30, view: viewer.view, keys: viewer.keys })
  const out = () => app.graphics()
  // Nothing is sent while the screen may still be cleared after starting.
  for (let i = 0; i < 26; i++) app.press("]") // cell 27, the attention mask plot
  assert.equal(out(), "", "no images in the first moments")
  app.advance(200) // past the settle time: the plot is sent and placed
  let sent = out()
  assert.equal((sent.match(/a=t,f=100/g) ?? []).length, 1, "transmitted once")
  assert.match(sent, /\x1b7\x1b\[\d+;\d+H\x1b_Ga=p,i=\d+,p=1,x=0,y=0,w=445,h=\d+,c=\d+,r=\d+,C=1,q=2\x1b\\\x1b8/)
  // The cell's text still draws; the image rows are blank under the image, not half blocks.
  assert.doesNotMatch(app.screen().join("\n"), /[▀▄█]/)
  app.press("j") // a row down: the image moves and is cropped once partly out of view
  for (let i = 0; i < 14; i++) app.press("j")
  sent = out()
  assert.doesNotMatch(sent, /a=t,f=100/, "not sent again")
  assert.match(sent, /a=p,i=\d+,p=1,x=0,y=[1-9]\d*/, "cropped from a later row")
  app.press("G")
  assert.match(out(), /a=d,d=i,i=\d+/, "placement removed when out of view")
  assert.match(viewer.releaseImages(), /a=d,d=I,i=\d+/)
})

check("enlargePng: a valid PNG twice the size, each pixel repeated", () => {
  if (!existsSync(real)) return
  const notebook = JSON.parse(readFileSync(real, "utf8"))
  const output = notebook.cells.flatMap((c: any) => c.outputs ?? []).find((o: any) => o.data?.["image/png"])
  const png = Buffer.from([output.data["image/png"]].flat().join("").replace(/\s/g, ""), "base64")
  const small = decodePng(png)!
  const big = decodePng(enlargePng(png, 2))!
  assert.equal(big.width, small.width * 2)
  assert.equal(big.height, small.height * 2)
  for (const [x, y] of [[0, 0], [100, 50], [big.width - 1, big.height - 1]]) {
    const at = (y * big.width + x) * 4
    const from = ((y >> 1) * small.width + (x >> 1)) * 4
    assert.deepEqual([...big.pixels.subarray(at, at + 4)], [...small.pixels.subarray(from, from + 4)])
  }
})

check("matches are highlighted wherever the view is, among 400,000 of them", () => {
  const output = { output_type: "stream", name: "stdout", text: "a needle and a needle\n".repeat(200000) }
  const notebook = { cells: [{ cell_type: "code" as const, source: "needle = 1", execution_count: 1, outputs: [output] }] }
  const viewer = createViewer(notebook, "n", () => {})
  const app = createTestApp({ columns: 60, rows: 12, view: viewer.view, keys: viewer.keys })
  app.press("/")
  for (const ch of "needle") app.press(ch)
  app.press("enter")
  assert.equal(viewer.state().matches, 400001)
  const highlighted = () => {
    let count = 0
    for (let y = 0; y < 12; y++) for (let x = 0; x < 60; x++) if (app.cell(x, y).text === "l" && app.cell(x, y).bg !== app.cell(59, y).bg) count++
    return count
  }
  assert.equal(highlighted(), 1 + 2 * 7, "the source's match and two on each of the 7 output rows in view")
  for (let i = 0; i < 40; i++) app.press("pagedown")
  assert.ok(viewer.state().offset > 300)
  assert.equal(highlighted(), 2 * 9, "two on every row, deep in the output")
  app.press("G")
  assert.equal(highlighted(), 2 * 8, "and at the end, above the blank last row")
})

check("a resize keeps the current match", () => {
  const { app, viewer } = open("fixtures/sample.ipynb")
  app.press("/")
  for (const ch of "attention") app.press(ch)
  app.press("enter")
  app.press("n")
  const before = viewer.state()
  assert.ok(before.matchIndex > 0 && before.matches > before.matchIndex)
  app.resize(70, 30)
  assert.equal(viewer.state().matchIndex, before.matchIndex)
})

check("a resize keeps the place in a long cell, and the current match in view", () => {
  const output = { output_type: "stream", name: "stdout", text: Array.from({ length: 400 }, (_, i) => `row ${i} of a long output that wraps when the view is narrow\n`).join("") }
  const notebook = { cells: [{ cell_type: "code" as const, source: "x", execution_count: 1, outputs: [output] }, { cell_type: "markdown" as const, source: "end" }] }
  const viewer = createViewer(notebook, "n", () => {})
  const app = createTestApp({ columns: 100, rows: 20, view: viewer.view, keys: viewer.keys })
  const screen = () => app.screen().join("\n")
  app.press("/")
  for (const ch of "row 250 ") app.press(ch)
  app.press("enter")
  assert.match(screen(), /row 250 of/)
  app.resize(40, 20)
  assert.match(screen(), /row 250 of/, "the match is still in view after the output wraps")
  assert.equal(viewer.state().matchIndex, 0)
  app.press("escape")
  for (let i = 0; i < 5; i++) app.press("pagedown")
  const before = viewer.state().offset / viewer.state().total
  app.resize(100, 20)
  const after = viewer.state().offset / viewer.state().total
  assert.ok(Math.abs(after - before) < 0.02, `was ${before.toFixed(3)} of the way down, now ${after.toFixed(3)}`)
})

check("a slow layout waits for a resize to end; a fast one follows it", () => {
  const notebook = { cells: [{ cell_type: "code" as const, source: "x = '" + "word ".repeat(30) + "'", execution_count: 1, outputs: [] }] }
  const rowsOf = (slowLayout: number, then: (app: ReturnType<typeof createTestApp>, rows: () => number) => void) => {
    const viewer = createViewer(notebook, "n", () => {}, { slowLayout })
    const app = createTestApp({ columns: 100, rows: 20, view: viewer.view, keys: viewer.keys })
    then(app, () => viewer.state().total)
  }
  rowsOf(-1, (app, rows) => {
    const wide = rows()
    app.resize(50, 20)
    assert.equal(rows(), wide, "still the old layout just after the resize")
    app.advance(60)
    app.resize(40, 20)
    app.advance(100)
    assert.equal(rows(), wide, "and while the size keeps changing")
    app.advance(150)
    assert.ok(rows() > wide, "laid out again once the size has settled")
  })
  rowsOf(1000, (app, rows) => {
    const wide = rows()
    app.resize(40, 20)
    assert.ok(rows() > wide, "a quick layout doesn't wait")
  })
})

/** A one-code-cell notebook printed 60 columns wide, without its colours. */
function printed(outputs: object[], source = "x", width = 60) {
  const notebook = { cells: [{ cell_type: "code" as const, source, execution_count: 1, outputs }] }
  return printNotebookWithImages(notebook as any, "n", width).text.replace(/\x1b\[[0-9;]*m/g, "")
}

check("a progress bar shows its last state: carriage returns and backspaces write over", () => {
  const bar = "\r  0%|          | 0/3\r 50%|#####     | 1/3\r100%|##########| 3/3 [00:01]\nab\bc\ndone\r\n"
  const text = printed([{ output_type: "stream", name: "stderr", text: bar }])
  assert.match(text, /│ 100%\|##########\| 3\/3 \[00:01\]\n│ ac\n│ done\n/)
  assert.doesNotMatch(text, /50%|␍|␈/)
})

check("entities in hex, out of range or unknown don't stop a table or a markdown cell", () => {
  const html = "<table><tr><td>it&#x27;s</td><td>&#99999999999;</td><td>&toString;</td></tr></table>"
  assert.match(printed([{ output_type: "execute_result", data: { "text/html": html } }], "x", 80), /it's │ &#99999999999; │ &toString;/)
  const notebook = { cells: [{ cell_type: "markdown" as const, source: "a &#x27; &#99999999999; &constructor; &rarr; b" }] }
  assert.match(printNotebookWithImages(notebook, "n", 80).text, /a ' &#99999999999; &constructor; → b/)
})

check("an output of 200,000 lines prints", () => {
  const text = printed([{ output_type: "stream", name: "stdout", text: "line\n".repeat(200000) }])
  assert.equal(text.split("\n").length, 200000 + 4)
})

check("a damaged PNG leaves its rows empty instead of stopping the print", () => {
  // A whole header (10 by 10, RGBA) and image data cut short.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk"
  assert.equal(decodePng(Buffer.from(png, "base64")), null)
  assert.match(printed([{ output_type: "display_data", data: { "image/png": png } }]), /│ x\n│\n/)
})

check("code wraps before a wide character that doesn't fit, and reads \\r\\n as line ends", () => {
  const text = printed([], "a = 1\r\nb = '" + "😀".repeat(30) + "'", 34)
  assert.doesNotMatch(text, /\ufffd|␍/)
  assert.match(text, /│ a = 1\n│ b = '(😀){13}\n│ (😀){16}\n│ 😀'\n/)
})

const broken = {
  cells: [
    null,
    7,
    { cell_type: "code", source: 5, outputs: "none", execution_count: "x" },
    { cell_type: "mystery", source: ["kept ", "as raw"] },
    { cell_type: "code", source: "ok = 1", execution_count: 2, outputs: [null, { output_type: "error", traceback: "oops" }, { output_type: "stream", text: { no: 1 } }, { output_type: "execute_result", data: "text" }] },
  ],
  metadata: { kernelspec: { language: { not: "a string" } } },
}

check("a notebook with broken cells and outputs shows what it can", () => {
  const notebook = broken
  const text = printNotebookWithImages(notebook, "n", 60).text.replace(/\x1b\[[0-9;]*m/g, "")
  assert.match(text, /▾ \[1\] In \[ \]/)
  assert.match(text, /▾ \[2\] raw ─+\n│ kept as raw/)
  assert.match(text, /▾ \[3\] In \[2\] ─+\n│ ok = 1\n│ Error\n/)
  const viewer = createViewer(notebook, "n", () => {})
  const app = createTestApp({ columns: 8, rows: 2, view: viewer.view, keys: viewer.keys })
  for (const key of ["]", "c", "o", "O", "E", "t", "/", "o", "enter", "n", "G"]) app.press(key)
  assert.match(createTestApp({ columns: 60, rows: 6, view: viewer.view, keys: viewer.keys }).screen()[0], /3 cells · python/)
})

check("the command line: piped output prints, and mistakes are said in one line", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, ["app.ts", ...args], { encoding: "utf8" })
  const piped = run("fixtures/sample.ipynb")
  assert.equal(piped.status, 0)
  assert.match(piped.stdout, /\[1\] markdown/)
  assert.equal(run("--print", "--rows", "3", "fixtures/sample.ipynb").stdout.split("\n").length, 4)
  for (const [args, status, message] of [
    [["--bogus", "fixtures/sample.ipynb"], 2, /^nbview: Unknown option '--bogus'\nusage: nbview/],
    [["--print", "--width", "abc", "fixtures/sample.ipynb"], 2, /^nbview: --width takes a whole number of 1 or more, not "abc"\n/],
    [[], 2, /^usage: nbview/],
    [["nope.ipynb"], 1, /^nbview: nope\.ipynb: ENOENT[^\n]*\n$/],
    [["README.md"], 1, /^nbview: README\.md: not a notebook \(it isn't JSON\)\n$/],
    [["package.json"], 1, /^nbview: package\.json: not a notebook \(it has no cells\)\n$/],
  ] as const) {
    const result = run(...args)
    assert.equal(result.status, status, args.join(" "))
    assert.match(result.stderr, message)
  }
  assert.match(run("--help").stdout, /^usage: nbview/)
})

// The native build (npm run build) checks types as it runs, so it can stop where Node goes on:
// it is held to Node's output whenever it is there and no older than the code and the dependencies.
const sources = [...readdirSync(".").filter((file) => file.endsWith(".ts") && file !== "test.ts"), "package-lock.json"]
const native = existsSync("app") && sources.every((file) => statSync(file).mtimeMs <= statSync("app").mtimeMs)
if (!native) console.log("skip the native build's checks: ./app is missing or older than the code (npm run build)")
else check("the native build prints what Node prints, broken notebooks too", () => {
  const brokenFile = join(mkdtempSync(join(tmpdir(), "nbview-")), "broken.ipynb")
  writeFileSync(brokenFile, JSON.stringify(broken))
  const files = ["fixtures/sample.ipynb", "fixtures/markdown.ipynb", brokenFile, ...(existsSync(real) ? [real] : [])]
  for (const file of files) {
    for (const width of ["40", "100"]) {
      const args = ["--print", "--width", width, file]
      const fromNode = spawnSync(process.execPath, ["app.ts", ...args], { encoding: "utf8", maxBuffer: 1 << 28 })
      const fromNative = spawnSync("./app", args, { encoding: "utf8", maxBuffer: 1 << 28 })
      assert.equal(fromNative.status, 0, `${file}: ${fromNative.stderr}`)
      assert.ok(fromNative.stdout === fromNode.stdout, `${file} at ${width} columns prints differently`)
    }
  }
  const piped = spawnSync("./app", ["fixtures/sample.ipynb"], { encoding: "utf8", timeout: 10000 })
  assert.equal(piped.status, 0, "piped, it prints instead of waiting for keys")
  assert.match(piped.stdout, /\[1\] markdown/)
  assert.match(spawnSync("./app", ["--bogus"], { encoding: "utf8" }).stderr, /^nbview: Unknown option '--bogus'\nusage: nbview/)
  assert.match(spawnSync("./app", ["package.json"], { encoding: "utf8" }).stderr, /^nbview: package\.json: not a notebook \(it has no cells\)\n$/)
})

check("print lists each plot with its rows, for the yazi preview", () => {
  if (!existsSync(real)) return
  const { text, images } = printNotebookWithImages(JSON.parse(readFileSync(real, "utf8")), "a", 70)
  assert.equal(images.length, 4)
  const lines = text.split("\n")
  for (const image of images) {
    assert.ok(image.start + image.rows <= lines.length)
    assert.match(lines[image.start], /[▀▄█]/, "its rows hold the half blocks")
  }
})

// After every check: a failure anywhere above fails the run.
if (failures) process.exitCode = 1
