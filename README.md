# nbview

Read Jupyter notebooks (`.ipynb`) in the terminal, and preview them in [yazi](https://yazi-rs.github.io).

- Markdown with its math as Unicode text (`$d_k$` → dₖ, `$\sqrt{d_k}$` → √dₖ; `$$…$$` centred on its own lines), common HTML in it (`<img>` as a link, `<br>`, `<b>`, `&lt;`), and `<details>` that start closed, as in VS Code, Python with syntax highlighting, and outputs: streams, results, errors with tracebacks.
- Plots (`image/png`) are shown as the images themselves in terminals with the kitty graphics
  protocol (kitty, Ghostty, Rex, WezTerm), and as colored half-blocks everywhere else.
- pandas DataFrames are drawn as aligned tables.
- Search, collapsible cells, foldable markdown sections and an outline of the headings.

It is read-only: it doesn't run or edit cells.

## Use

Needs Node.js 24 or later.

```sh
npm install
node app.ts notebook.ipynb
```

| Key | Action |
| --- | --- |
| ↑ ↓ PgUp PgDn Space, `j` `k` | Scroll |
| `]` `[` | Next / previous cell |
| `g` `G` | Top / end |
| `/` | Search; Enter keeps the matches, Esc clears them |
| `n` `N` | Next / previous match (next / previous cell when there is no search) |
| Enter, `c` | On a heading, fold its section; on any other cell, collapse it |
| `o` `O` | Hide outputs of this cell / of every cell |
| `e` | Open the next closed `<details>` in view (an interview answer); when all in view are open, close them |
| `E` | Open or close every `<details>` |
| `C` | Collapse or expand every cell |
| `t` | Outline of the headings; Enter jumps, Esc returns |
| `q` | Quit |

Piped or redirected (`nbview notebook.ipynb | less -R`), it prints the notebook instead of opening
the viewer. A file that isn't quite a notebook still shows what it has: cells and outputs that can't
be read are left out.

Handy alias:

```sh
alias nbview='node ~/github-projects/nbview/app.ts'
```

### Native build

```sh
npm run build   # writes ./app
./app notebook.ipynb
```

`npm run build` compiles nbview into one native executable with
[scriptc](https://www.npmjs.com/package/scriptc) (needs clang). It starts about 10× faster than
`node app.ts`, since there is no Node.js to start, and prints the same output byte for byte. The
binary isn't committed: build it after cloning and after changing the code. If npm skipped scriptc's
install script, run `node node_modules/scriptc/scripts/install-native.mjs` once first.

## Plots

How the viewer shows plots depends on the terminal; `NBVIEW_IMAGES` overrides it.

| Mode | Where | How |
| --- | --- | --- |
| `tui` | kitty, Ghostty (and half blocks elsewhere) | tui's own drawing, through kitty's Unicode placeholders |
| `kitty` | Rex, WezTerm, or `NBVIEW_IMAGES=kitty` | nbview sends each PNG once and places it at its cells, cropped to the rows in view |

In `kitty` mode:

- A plot moves with the text, is cropped at the top and bottom edges, and is taken down when it
  leaves the view; quitting frees every image the terminal holds for nbview.
- Images are sent just after the terminal's screen is cleared on start and on resize (nbview watches
  its own output for the clear), since in Rex that clear deletes the images too.
- Visible plots are placed again each second, because Rex drops placements made while their tab is
  hidden.

## Print mode

```sh
./app --print --width 80 [--rows N] notebook.ipynb
./app --print --width 80 --out FILE notebook.ipynb
```

Writes the rendered notebook as ANSI-colored text, without the interface, straight from the layout.
Plots are averaged down to their cells as they're decoded, then drawn in half blocks.

- `--rows N` stops after N rows, laying out only the cells it needs, so the top of a huge notebook
  prints as fast as a small one.
- `--out FILE` writes `FILE` and `FILE.idx`: the line count, then the byte offset of every 100th line,
  so a reader can seek to any row. After a line `images`, the index lists each plot as
  `start rows columns`, with its PNG beside it as `FILE.img<n>.png`.
- `--enlarge N --out OUT.png IN.png` writes a plot N times larger, each pixel repeated, for a
  terminal that draws image pixels at the screen's density.

On a 6.2 MB notebook (1,500 cells, 80 plots), the native build prints the first screen in about
20 ms and the whole notebook in about 450 ms.

## yazi preview

The previewer plugin lives in [gerkoh/dotfiles](https://github.com/gerkoh/dotfiles) at
`yazi/plugins/nbview.yazi/main.lua`. Register it as both previewer and preloader in `yazi.toml`:

```toml
[plugin]
prepend_previewers = [
	{ url = "*.ipynb", run = "nbview" },
]
prepend_preloaders = [
	{ url = "*.ipynb", run = "nbview" },
]
```

- The preloader renders each notebook once, in the background, into yazi's cache with `--out`.
- Scrolling with `J` / `K` reads only the rows in view from that cache, seeking through the index,
  and starts no process: about 0.4 ms a step inside yazi, at any depth of any size of notebook.
- Until the cache is ready, the preview renders only the rows in view with `--rows`.
- Where yazi can show images, the first plot wholly in view is drawn as the real image over its rows;
  a plot cut by the top or bottom edge, or a second one, stays in half blocks. In Rex, which draws
  image pixels at the screen's density, the plugin enlarges a plot twice (`--enlarge 2`) the first
  time it shows it and keeps the copy; raise yazi's image size limit so the copies fit:

```toml
[preview]
max_width  = 2000
max_height = 2000
```

The plugin uses the native build at `~/github-projects/nbview/app` when it's there, and otherwise
`node app.ts` with node at `/opt/homebrew/bin/node`; change the lines at the top of `main.lua` if
yours are elsewhere.

## Develop

```sh
npm test
```

`test.ts` drives the viewer headless with tui's `createTestApp`, against `fixtures/sample.ipynb`.
When `./app` is built and no older than the code, the tests also hold the native build to what Node
prints. It checks types as it runs, so it can stop on a value Node lets through: run
`npm run build && npm test` before relying on a change. CI does both on Linux and macOS.

Dependencies are kept current by [Renovate](https://docs.renovatebot.com) (`renovate.json`): an
update that has been public for a week and passes CI merges itself, and one that fails stays open as
a pull request. `.npmrc` holds `npm install` to the same week.

| File | What it does |
| --- | --- |
| `app.ts` | Command line: the viewer, print mode, the cache for yazi, and `--enlarge` |
| `viewer.ts` | Layout, collapsing, search, outline, drawing, keys, and kitty image placement |
| `print.ts` | Print mode: writes ANSI from the layout, and plots in half blocks |
| `markdown.ts` | Prepares markdown cells for tui's markdown: math as Unicode text, display math split out, common HTML as markdown |
| `math.ts` | LaTeX math as one line of Unicode text |
| `html.ts` | Turns an HTML `<table>` output into rows |
| `png.ts` | A small PNG decoder for plot outputs (8-bit, not interlaced), with a fitted mode that averages a plot down as it decodes, and an encoder for enlarged plots |
