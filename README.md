# nbview

Read Jupyter notebooks (`.ipynb`) in the terminal, and preview them in [yazi](https://yazi-rs.github.io).

- Markdown, Python with syntax highlighting, and outputs: streams, results, errors with tracebacks.
- Plots (`image/png`) are drawn as images in terminals with the kitty graphics protocol (kitty,
  Ghostty) and as colored half-blocks everywhere else.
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
| `C` | Collapse or expand every cell |
| `t` | Outline of the headings; Enter jumps, Esc returns |
| `q` | Quit |

Handy alias:

```sh
alias nbview='node ~/github-projects/nbview/app.ts'
```

`npm run build` makes one native executable with [scriptc](https://www.npmjs.com/package/scriptc) (needs clang).

## Print mode

```sh
node app.ts --print --width 80 [--rows N] notebook.ipynb
```

Writes the rendered notebook to stdout as ANSI-colored text, without the interface.

## yazi preview

The previewer plugin lives in [gerkoh/dotfiles](https://github.com/gerkoh/dotfiles) at
`yazi/plugins/nbview.yazi/main.lua`. It runs print mode at the preview's width, and `J` / `K` scroll
it. Register it in `yazi.toml`:

```toml
[plugin]
prepend_previewers = [
	{ url = "*.ipynb", run = "nbview" },
]
```

The plugin expects this repository at `~/github-projects/nbview` and node at `/opt/homebrew/bin/node`;
change the two lines at the top of `main.lua` otherwise.

## Develop

```sh
npm test
```

`test.ts` drives the viewer headless with tui's `createTestApp`, against `fixtures/sample.ipynb`.

| File | What it does |
| --- | --- |
| `app.ts` | Command line: the viewer or print mode |
| `viewer.ts` | Layout, collapsing, search, outline, drawing and keys |
| `print.ts` | Renders the whole notebook headless and converts the cells to ANSI |
| `html.ts` | Turns an HTML `<table>` output into rows |
| `png.ts` | A small PNG decoder for plot outputs (8-bit, not interlaced) |
