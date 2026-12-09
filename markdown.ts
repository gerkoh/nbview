// Prepares a markdown cell for tui's markdown, which doesn't know Jupyter's extras: math in $…$
// becomes Unicode text, escaped so the markdown shows it as it is, and $$…$$ paragraphs split out.
import { latexToLines, latexToText } from "./math.ts"

/** Backslash-escapes ASCII punctuation, so markdown shows text as written (tui unescapes it). */
const escapeMarkdown = (value: string) => value.replace(/[!-/:-@[-`{-~]/g, "\\$&")

/**
 * Code (fenced blocks and inline spans) and escaped dollars, swapped for placeholders while math is
 * found, so neither is read as math; `restore` puts them back.
 */
function protect(source: string) {
  const kept: string[] = []
  const hold = (text: string) => `\u0000${kept.push(text) - 1}\u0001`
  const masked = source
    .replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[`~]*[ \t]*(?=\n|$)|$)/gm, hold)
    .replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)|(`+)(?!`)\1/g, hold)
    .replace(/\\\$/g, hold)
  const restore = (text: string) => text.replace(/\u0000(\d+)\u0001/g, (_, i) => kept[Number(i)])
  return { masked, restore }
}

/**
 * Math in `source` as Unicode text: $$…$$, and $…$ where the opening $ is followed by a non-space,
 * the closing $ follows a non-space and isn't followed by a digit (so "$5 and $10" stays money),
 * and no blank line is between them.
 */
export function inlineMath(source: string): string {
  const { masked, restore } = protect(source)
  const out = masked.replace(/\$\$([\s\S]+?)\$\$|\$(?=\S)((?:[^$\n]|\n(?!\s*\n))*?\S)\$(?!\d)/g, (whole, display, inline) => {
    const latex = display ?? inline
    if (/\u0000/.test(latex)) return whole // reaches into code: not math
    return escapeMarkdown(latexToText(latex))
  })
  return restore(out)
}

/** A markdown cell's parts: markdown, and display math that stands as its own paragraph. */
export type Block = { kind: "markdown"; text: string } | { kind: "math"; lines: string[] }

/** Splits out each $$…$$ that starts and ends its own lines; code is left alone. */
export function splitBlocks(source: string): Block[] {
  const { masked, restore } = protect(source)
  const blocks: Block[] = []
  let last = 0
  const pushMarkdown = (text: string) => {
    if (text.trim()) blocks.push({ kind: "markdown", text: restore(text) })
  }
  for (const match of masked.matchAll(/^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*$/gm)) {
    if (/\u0000/.test(match[1])) continue
    pushMarkdown(masked.slice(last, match.index))
    blocks.push({ kind: "math", lines: latexToLines(restore(match[1])) })
    last = match.index! + match[0].length
  }
  pushMarkdown(masked.slice(last))
  return blocks
}
