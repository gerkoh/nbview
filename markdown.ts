// Prepares a markdown cell for tui's markdown, which doesn't know Jupyter's extras: math in $…$
// becomes Unicode text, escaped so the markdown shows it as it is, and $$…$$ paragraphs split out.
import { latexToLines, latexToText, subscript, superscript } from "./math.ts"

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

/** An attribute's value from an HTML tag's text. */
const attribute = (tag: string, name: string) =>
  new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? ""

/**
 * Common HTML in markdown as the markdown it means: images and links as links, <br> as a line
 * break, <b> <i> <code> <s> as their markdown, <sub> <sup> as Unicode; comments are dropped, and
 * layout-only tags (<span>, <div>, <p>, <font>, <center>, <u>) are dropped for their text, and
 * entities (&lt; &amp; &#8594;) become their characters.
 * Code is left alone.
 */
export function inlineHtml(source: string): string {
  const { masked, restore } = protect(source)
  const out = masked
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<img\b[^>]*>/gi, (tag) => imageLink(attribute(tag, "alt"), attribute(tag, "src")))
    .replace(/!\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, (_, alt, src) => imageLink(alt, src))
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (whole, text) => {
      const href = attribute(whole.slice(0, whole.indexOf(">") + 1), "href")
      return href ? `[${text}](${href})` : text
    })
    .replace(/^(.*)$/gm, (line) => line.replace(/<br\s*\/?>/gi, /^\s*\|/.test(line) ? " " : "\\\n"))
    .replace(/<\/?(?:b|strong)>/gi, "**")
    .replace(/<\/?(?:i|em)>/gi, "*")
    .replace(/<\/?(?:s|del|strike)>/gi, "~~")
    .replace(/<code>([\s\S]*?)<\/code>/gi, (_, code) => "`" + code + "`")
    .replace(/<kbd>([\s\S]*?)<\/kbd>/gi, (_, key) => "`" + key + "`")
    .replace(/<sub>([^<]*)<\/sub>/gi, (_, text) => escapeMarkdown(subscript(text)))
    .replace(/<sup>([^<]*)<\/sup>/gi, (_, text) => escapeMarkdown(superscript(text)))
    .replace(/^[ \t]*<hr\s*\/?>[ \t]*$/gim, "---")
    .replace(/<\/?(?:span|div|p|font|center|u|small|big|mark|section|article)\b[^>]*>/gi, "")
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (whole, name: string) => {
      const code = name[0] === "#" ? Number(name[1].toLowerCase() === "x" ? "0" + name.slice(1) : name.slice(1)) : NaN
      const char = Number.isNaN(code) ? ENTITIES[name] : String.fromCodePoint(code)
      return char === undefined ? whole : escapeMarkdown(char)
    })
  return restore(out)
}

const ENTITIES: Record<string, string> = {
  lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: "\u00a0", ndash: "–", mdash: "—", hellip: "…",
  times: "×", divide: "÷", rarr: "→", larr: "←", harr: "↔", rArr: "⇒", le: "≤", ge: "≥", ne: "≠",
  plusmn: "±", deg: "°", middot: "·", bull: "•", copy: "©", trade: "™", check: "✓",
}

const imageLink = (alt: string, src: string) => `[image${alt ? ": " + escapeMarkdown(alt) : ""}](${src})`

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

/** A markdown cell's parts: markdown, display math on its own lines, and <details> folds. */
export type Block =
  | { kind: "markdown"; text: string }
  | { kind: "math"; lines: string[] }
  | { kind: "details"; summary: string; open: boolean; blocks: Block[] }

const DETAILS = /<details\b([^>]*)>|<\/details\s*>/gi

/**
 * Splits out each $$…$$ that starts and ends its own lines, and each <details> (with the parts of
 * its body, nested ones included); code is left alone.
 */
export function splitBlocks(source: string): Block[] {
  const { masked, restore } = protect(source)
  const blocks: Block[] = []
  let last = 0
  const pushText = (text: string) => {
    let at = 0
    for (const match of text.matchAll(/^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*$/gm)) {
      if (/\u0000/.test(match[1])) continue
      pushMarkdown(text.slice(at, match.index))
      blocks.push({ kind: "math", lines: latexToLines(restore(match[1])) })
      at = match.index! + match[0].length
    }
    pushMarkdown(text.slice(at))
  }
  const pushMarkdown = (text: string) => {
    if (text.trim()) blocks.push({ kind: "markdown", text: restore(text) })
  }
  // Each top-level <details> to its matching </details>; an unclosed one runs to the end.
  let depth = 0
  let start = 0
  let attributes = ""
  for (const match of masked.matchAll(DETAILS)) {
    if (match[0][1] !== "/") {
      if (depth++ === 0) {
        pushText(masked.slice(last, match.index))
        start = match.index! + match[0].length
        attributes = match[1]
      }
    } else if (depth > 0 && --depth === 0) {
      blocks.push(details(restore(masked.slice(start, match.index)), attributes))
      last = match.index! + match[0].length
    }
  }
  if (depth > 0) {
    blocks.push(details(restore(masked.slice(start)), attributes))
    return blocks
  }
  pushText(masked.slice(last))
  return blocks
}

/** A <details> block from its inside: its <summary> (or "Details", as browsers show) and its body. */
function details(inside: string, attributes: string): Block {
  const summary = /^\s*<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(inside)
  const body = summary ? inside.slice(summary[0].length) : inside
  return {
    kind: "details",
    summary: summary ? summary[1].trim().replace(/\s+/g, " ") : "Details",
    open: /\bopen\b/i.test(attributes),
    blocks: splitBlocks(body),
  }
}
