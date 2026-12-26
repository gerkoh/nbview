// LaTeX math as one line of Unicode text, for the $…$ and $$…$$ in markdown cells: subscripts and
// superscripts as Unicode where every character has one (d_k → dₖ, 10^{-9} → 10⁻⁹) and spelled out
// where not (d_{model} → d_model), symbols and Greek letters as themselves, fractions as a/b,
// square roots as √x, and matrices as [a b; c d]. Spacing follows TeX's: what the source spaces
// doesn't matter, operators and relations are spaced, and nothing is spaced in a script.

const SUB: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "−": "₋", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
  a: "ₐ", e: "ₑ", h: "ₕ", i: "ᵢ", j: "ⱼ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ", o: "ₒ", p: "ₚ", r: "ᵣ",
  s: "ₛ", t: "ₜ", u: "ᵤ", v: "ᵥ", x: "ₓ", β: "ᵦ", γ: "ᵧ", ρ: "ᵨ", φ: "ᵩ", χ: "ᵪ",
}
const SUP: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "−": "⁻", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", "′": "′", "″": "″", "*": "*", "⊤": "ᵀ",
  a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", i: "ⁱ", j: "ʲ", k: "ᵏ", l: "ˡ",
  m: "ᵐ", n: "ⁿ", o: "ᵒ", p: "ᵖ", r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", x: "ˣ", y: "ʸ",
  z: "ᶻ", A: "ᴬ", B: "ᴮ", D: "ᴰ", E: "ᴱ", G: "ᴳ", H: "ᴴ", I: "ᴵ", J: "ᴶ", K: "ᴷ", L: "ᴸ", M: "ᴹ",
  N: "ᴺ", O: "ᴼ", P: "ᴾ", R: "ᴿ", T: "ᵀ", U: "ᵁ", V: "ⱽ", W: "ᵂ", β: "ᵝ", γ: "ᵞ", δ: "ᵟ", θ: "ᶿ",
  φ: "ᵠ", χ: "ᵡ",
}

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ", eta: "η",
  theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ",
  omicron: "ο", pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ",
  upsilon: "υ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ",
  Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ",
  Omega: "Ω",
}
type Kind = "ord" | "bin" | "rel" | "open" | "close" | "punct" | "op" | "space"
// Symbols by command name, with how TeX spaces them.
const SYMBOLS: Record<string, [string, Kind]> = {
  cdot: ["·", "bin"], times: ["×", "bin"], div: ["÷", "bin"], pm: ["±", "bin"], mp: ["∓", "bin"],
  odot: ["⊙", "bin"], otimes: ["⊗", "bin"], oplus: ["⊕", "bin"], circ: ["∘", "bin"], ast: ["∗", "bin"],
  star: ["⋆", "bin"], cup: ["∪", "bin"], cap: ["∩", "bin"], wedge: ["∧", "bin"], vee: ["∨", "bin"],
  setminus: ["∖", "bin"], bullet: ["•", "bin"],
  le: ["≤", "rel"], leq: ["≤", "rel"], ge: ["≥", "rel"], geq: ["≥", "rel"], ne: ["≠", "rel"],
  neq: ["≠", "rel"], approx: ["≈", "rel"], equiv: ["≡", "rel"], sim: ["∼", "rel"], simeq: ["≃", "rel"],
  propto: ["∝", "rel"], in: ["∈", "rel"], notin: ["∉", "rel"], ni: ["∋", "rel"], subset: ["⊂", "rel"],
  subseteq: ["⊆", "rel"], supset: ["⊃", "rel"], supseteq: ["⊇", "rel"], to: ["→", "rel"],
  rightarrow: ["→", "rel"], leftarrow: ["←", "rel"], gets: ["←", "rel"], Rightarrow: ["⇒", "rel"],
  Leftarrow: ["⇐", "rel"], leftrightarrow: ["↔", "rel"], Leftrightarrow: ["⇔", "rel"], iff: ["⟺", "rel"],
  implies: ["⟹", "rel"], mapsto: ["↦", "rel"], ll: ["≪", "rel"], gg: ["≫", "rel"], mid: ["∣", "rel"],
  coloneqq: ["≔", "rel"], perp: ["⊥", "rel"], parallel: ["∥", "rel"],
  infty: ["∞", "ord"], partial: ["∂", "ord"], nabla: ["∇", "ord"], forall: ["∀", "ord"],
  exists: ["∃", "ord"], emptyset: ["∅", "ord"], varnothing: ["∅", "ord"], ell: ["ℓ", "ord"],
  top: ["⊤", "ord"], bot: ["⊥", "ord"], prime: ["′", "ord"], dots: ["…", "ord"], ldots: ["…", "ord"],
  cdots: ["⋯", "ord"], vdots: ["⋮", "ord"], ddots: ["⋱", "ord"], neg: ["¬", "ord"], lnot: ["¬", "ord"],
  angle: ["∠", "ord"], degree: ["°", "ord"], hbar: ["ℏ", "ord"], Re: ["ℜ", "ord"], Im: ["ℑ", "ord"],
  aleph: ["ℵ", "ord"], checkmark: ["✓", "ord"],
  sum: ["∑", "op"], prod: ["∏", "op"], int: ["∫", "op"], oint: ["∮", "op"], bigcup: ["⋃", "op"],
  bigcap: ["⋂", "op"], coprod: ["∐", "op"],
  langle: ["⟨", "open"], rangle: ["⟩", "close"], lfloor: ["⌊", "open"], rfloor: ["⌋", "close"],
  lceil: ["⌈", "open"], rceil: ["⌉", "close"], lvert: ["|", "open"], rvert: ["|", "close"],
  lVert: ["‖", "open"], rVert: ["‖", "close"], vert: ["|", "ord"], Vert: ["‖", "ord"],
  colon: [":", "punct"],
}
// Operator names: upright, and spaced from a letter that follows.
const OPERATORS = new Set(
  "sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh exp log ln lg max min sup inf arg argmax argmin lim liminf limsup det dim ker deg gcd Pr mod softmax".split(" "),
)
const SPACES: Record<string, string> = {
  ",": " ", ":": " ", ";": " ", " ": " ", "!": "", quad: "  ", qquad: "    ", enspace: " ",
  thinspace: " ", medspace: " ", thickspace: " ", negthinspace: "",
}
// Commands that change only the look, which one line of text can't show.
const IGNORED = new Set(
  "displaystyle textstyle scriptstyle scriptscriptstyle limits nolimits big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr middle nonumber notag label tag".split(" "),
)
const DOUBLE_STRUCK: Record<string, string> = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", P: "ℙ", E: "𝔼", "1": "𝟙" }
const CALLIGRAPHIC: Record<string, string> = {
  L: "ℒ", N: "𝒩", O: "𝒪", D: "𝒟", X: "𝒳", Y: "𝒴", H: "ℋ", F: "ℱ", M: "ℳ", B: "ℬ", E: "ℰ", R: "ℛ", I: "ℐ",
  A: "𝒜", C: "𝒞", G: "𝒢", P: "𝒫", S: "𝒮", T: "𝒯", U: "𝒰", V: "𝒱", W: "𝒲", Z: "𝒵",
}
const ACCENTS: Record<string, string> = {
  hat: "̂", widehat: "̂", bar: "̄", overline: "̅", tilde: "̃",
  widetilde: "̃", vec: "⃗", dot: "̇", ddot: "̈", check: "̌", acute: "́",
  grave: "̀", breve: "̆", underline: "̲",
}
const DELIMITERS: Record<string, string> = {
  "\\{": "{", "\\}": "}", "\\langle": "⟨", "\\rangle": "⟩", "\\|": "‖", "\\lVert": "‖", "\\rVert": "‖",
  "\\lvert": "|", "\\rvert": "|", "\\vert": "|", "\\Vert": "‖", "\\lfloor": "⌊", "\\rfloor": "⌋",
  "\\lceil": "⌈", "\\rceil": "⌉", ".": "",
}
const MATRIX_BRACKETS: Record<string, [string, string]> = {
  matrix: ["", ""], pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"],
  Vmatrix: ["‖", "‖"], smallmatrix: ["", ""], array: ["", ""], cases: ["{ ", ""], aligned: ["", ""],
  align: ["", ""], "align*": ["", ""], gathered: ["", ""], split: ["", ""], equation: ["", ""],
  "equation*": ["", ""],
}

interface Item {
  text: string
  kind: Kind
}

/** One line of Unicode for a LaTeX formula. */
export function latexToText(source: string): string {
  const tokens = tokenize(source)
  let at = 0
  const peek = () => tokens[at]
  const next = () => tokens[at++]

  /** A {…} group's tokens as source text, for \text and \begin{name}. */
  function rawGroup(): string {
    if (peek() !== "{") return next() ?? ""
    next()
    let depth = 1
    let out = ""
    while (at < tokens.length) {
      const token = next()
      if (token === "{") depth++
      else if (token === "}" && --depth === 0) break
      out += token
    }
    return out
  }

  /** The next argument, parsed: a {…} group or a single token. */
  function argument(script: boolean): Item[] {
    if (peek() === "{") {
      next()
      return list((token) => token === "}", script, true)
    }
    const items: Item[] = []
    atom(items, script)
    return items
  }

  /** Items until `stop` matches a token, which is consumed when `consume`. */
  function list(stop: (token: string) => boolean, script: boolean, consume: boolean): Item[] {
    const items: Item[] = []
    while (at < tokens.length && !stop(peek())) atom(items, script)
    if (consume && at < tokens.length) next()
    return items
  }

  function atom(items: Item[], script: boolean) {
    const token = next()
    if (token === undefined) return
    if (/^\s+$/.test(token)) return
    if (token === "{") {
      const inner = list((t) => t === "}", script, true)
      items.push({ text: join(inner, script), kind: "ord" })
      return
    }
    if (token === "}") return
    if (token === "^" || token === "_") {
      const target = items.at(-1) ?? (items.push({ text: "", kind: "ord" }), items.at(-1)!)
      const arg = argument(true)
      // A script on its own operator (\sum_i, \max_x) stays an operator.
      target.text += token === "^" ? sup(arg) : sub(arg)
      return
    }
    if (token === "'") {
      const target = items.at(-1)
      if (target) target.text += "′"
      return
    }
    if (token === "&") {
      items.push({ text: "  ", kind: "space" })
      return
    }
    if (token === "\\\\") {
      items.push({ text: "; ", kind: "space" })
      return
    }
    if (token.startsWith("\\")) return command(token.slice(1), items, script)
    if (token === "~") return void items.push({ text: " ", kind: "space" })
    if ("+-*".includes(token)) return void items.push({ text: token === "-" ? "−" : token === "*" ? "∗" : token, kind: "bin" })
    if ("=<>".includes(token)) {
      // := and the like stay together.
      const last = items.at(-1)
      if (last && last.kind === "rel") {
        last.text += token
        return
      }
      if (token === "=" && last?.text === ":" && last.kind === "punct") {
        last.text = ":="
        last.kind = "rel"
        return
      }
      return void items.push({ text: token, kind: "rel" })
    }
    if (token === "(" || token === "[") return void items.push({ text: token, kind: "open" })
    if (token === ")" || token === "]") return void items.push({ text: token, kind: "close" })
    if (token === "," || token === ";") return void items.push({ text: token, kind: "punct" })
    if (token === ":") return void items.push({ text: token, kind: "punct" })
    items.push({ text: token, kind: "ord" })
  }

  function command(name: string, items: Item[], script: boolean) {
    if (Object.hasOwn(GREEK, name)) return void items.push({ text: GREEK[name], kind: "ord" })
    if (Object.hasOwn(SYMBOLS, name)) {
      const [text, kind] = SYMBOLS[name]
      return void items.push({ text, kind })
    }
    if (Object.hasOwn(SPACES, name)) return void items.push({ text: script ? "" : SPACES[name], kind: "space" })
    if (OPERATORS.has(name)) return void items.push({ text: name, kind: "op" })
    if (IGNORED.has(name)) return
    if (name.length === 1 && !/[a-zA-Z]/.test(name)) {
      // \{ \} \_ \% \$ \# \& \| and the like are the characters themselves.
      const text = name === "|" ? "‖" : name
      return void items.push({ text, kind: name === "{" ? "open" : name === "}" ? "close" : "ord" })
    }
    switch (name) {
      case "frac":
      case "dfrac":
      case "tfrac":
      case "cfrac": {
        const top = join(argument(false), script)
        const bottom = join(argument(false), script)
        return void items.push({ text: `${group(top)}/${group(bottom)}`, kind: "ord" })
      }
      case "binom":
      case "dbinom":
      case "tbinom": {
        const top = join(argument(false), script)
        const bottom = join(argument(false), script)
        return void items.push({ text: `C(${top}, ${bottom})`, kind: "ord" })
      }
      case "sqrt": {
        let index = ""
        if (peek() === "[") {
          next()
          index = join(list((t) => t === "]", true, true), true)
        }
        const inner = join(argument(false), script)
        const root = index === "3" ? "∛" : index === "4" ? "∜" : (index ? sup([{ text: index, kind: "ord" }]) : "") + "√"
        return void items.push({ text: root + group(inner), kind: "ord" })
      }
      case "text":
      case "textrm":
      case "textit":
      case "textbf":
      case "texttt":
      case "textsf":
      case "textnormal":
      case "mbox":
      case "hbox":
        return void items.push({ text: rawGroup().replace(/\\([{}_%$#&])/g, "$1"), kind: "ord" })
      case "operatorname":
      case "operatorname*":
        return void items.push({ text: rawGroup(), kind: "op" })
      case "mathrm":
      case "mathit":
      case "mathbf":
      case "mathsf":
      case "mathtt":
      case "boldsymbol":
      case "bm":
      case "mathnormal":
        return void items.push({ text: join(argument(script), script), kind: "ord" })
      case "mathbb":
      case "mathbbm":
      case "mathds": {
        const inner = join(argument(script), script)
        return void items.push({ text: [...inner].map((c) => DOUBLE_STRUCK[c] ?? c).join(""), kind: "ord" })
      }
      case "mathcal":
      case "mathscr": {
        const inner = join(argument(script), script)
        return void items.push({ text: [...inner].map((c) => CALLIGRAPHIC[c] ?? c).join(""), kind: "ord" })
      }
      case "left":
      case "right": {
        let delimiter = next() ?? ""
        while (/^\s+$/.test(delimiter)) delimiter = next() ?? ""
        const text = DELIMITERS[delimiter] ?? delimiter.replace(/^\\/, "")
        return void items.push({ text, kind: name === "left" ? "open" : "close" })
      }
      case "begin": {
        const env = rawGroup()
        if (env === "array") rawGroup() // the column spec
        const rows: string[][] = [[]]
        let cell: Item[] = []
        const end = () => {
          rows.at(-1)!.push(join(cell, script))
          cell = []
        }
        while (at < tokens.length) {
          const token = peek()
          if (token === "\\end") {
            next()
            rawGroup()
            break
          }
          if (token === "&") {
            next()
            end()
          } else if (token === "\\\\") {
            next()
            end()
            rows.push([])
          } else atom(cell, script)
        }
        end()
        while (rows.length > 1 && rows.at(-1)!.every((c) => !c)) rows.pop()
        const [open, close] = Object.hasOwn(MATRIX_BRACKETS, env) ? MATRIX_BRACKETS[env] : ["", ""]
        const separator = env === "cases" ? ", " : "  "
        const body = rows.map((row) => row.filter((c, i) => c || i === 0).join(separator)).join("; ")
        return void items.push({ text: open + body + close, kind: "ord" })
      }
      case "end":
        rawGroup()
        return
      case "not": {
        const items2: Item[] = []
        atom(items2, script)
        const negated: Record<string, string> = { "=": "≠", "∈": "∉", "⊂": "⊄", "≤": "≰", "≥": "≱", "≡": "≢", "∼": "≁" }
        const inner = items2[0]
        if (inner) items.push({ text: negated[inner.text] ?? inner.text + "̸", kind: inner.kind })
        return
      }
      case "overbrace":
      case "underbrace":
      case "boxed":
      case "phantom":
      case "hphantom":
      case "vphantom":
      case "mathop":
      case "mathbin":
      case "mathrel": {
        const inner = argument(script)
        const kind: Kind = name === "mathbin" ? "bin" : name === "mathrel" ? "rel" : name === "mathop" ? "op" : "ord"
        if (name.endsWith("phantom")) return void items.push({ text: " ", kind: "space" })
        return void items.push({ text: join(inner, script), kind })
      }
      case "stackrel":
      case "overset":
      case "underset": {
        argument(true)
        const base = argument(script)
        return void items.push({ text: join(base, script), kind: "rel" })
      }
    }
    if (Object.hasOwn(ACCENTS, name)) {
      const inner = join(argument(script), script)
      const mark = ACCENTS[name]
      // A mark on one character combines with it; on more, it follows the last.
      return void items.push({ text: inner + mark, kind: "ord" })
    }
    // Unknown: show the command as written.
    items.push({ text: "\\" + name, kind: "ord" })
  }

  const items = list(() => false, false, false)
  return join(items, false).trim()
}

/** Items as text, spaced as TeX spaces them outside scripts. */
function join(items: Item[], script: boolean): string {
  let out = ""
  let previous: Kind | null = null
  items.forEach((item, i) => {
    let kind = item.kind
    const following = items.slice(i + 1).find((it) => it.kind !== "space")
    // A binary operator with nothing on its left (or a relation or another operator there) is unary.
    let unary = false
    if (kind === "bin" && (previous === null || ["bin", "rel", "open", "punct", "op"].includes(previous) || !following)) {
      kind = "ord"
      unary = true
    }
    if (kind === "space") {
      // A thin space next to one already there adds nothing.
      if (!(item.text === " " && out.endsWith(" "))) out += item.text
    } else if (script) {
      out += item.text
    } else if (kind === "bin" || kind === "rel") {
      out = out.replace(/ +$/, "") + (out ? " " : "") + item.text + " "
    } else if (kind === "punct") {
      out = out.replace(/ +$/, "") + item.text + (item.text === ":" ? "" : " ")
    } else if (previous === "op" && kind !== "open" && out && !out.endsWith(" ")) {
      out += " " + item.text
    } else if (kind === "op" && (previous === "ord" || previous === "close") && out && !/[ /]$/.test(out)) {
      out += " " + item.text
    } else {
      out += item.text
    }
    if (item.kind !== "space") previous = unary ? "open" : kind
  })
  return script ? out : out.replace(/ +$/, "")
}

/** Wraps a fraction's or root's operand in parentheses unless it's one term. */
function group(text: string): string {
  return oneTerm(text) ? text : `(${text})`
}

/** Whether text reads as one term: no operator outside its parentheses (√(σ² + ϵ), 10000^(2i/d)). */
function oneTerm(text: string) {
  let outside = text
  for (let before = ""; before !== outside; ) {
    before = outside
    outside = outside.replace(/\([^()]*\)/g, "")
  }
  return !/[\s+−\-=/,<>·×]/.test(outside)
}

/** A script as Unicode when every character has a form, else spelled out after ^ or _. */
function script(items: Item[], map: Record<string, string>, mark: string): string {
  const text = join(items, true)
  const chars = [...text]
  if (chars.length && chars.every((c) => c in map)) return chars.map((c) => map[c]).join("")
  if (chars.length === 1 || /^[\p{L}\p{N}]+$/u.test(text)) return mark + text
  if (text.startsWith("(") && text.endsWith(")") && oneTerm(text) && !text.slice(1, -1).includes(")")) return mark + text
  return `${mark}(${text})`
}
const sup = (items: Item[]) => script(items, SUP, "^")
/** Text as Unicode superscript or subscript where every character has one, for HTML's <sup> and <sub>. */
export const superscript = (text: string) => script([{ text, kind: "ord" }], SUP, "^")
export const subscript = (text: string) => script([{ text, kind: "ord" }], SUB, "_")
const sub = (items: Item[]) => script(items, SUB, "_")

/** Commands, single characters, and runs of space. */
function tokenize(source: string): string[] {
  const tokens: string[] = []
  const pattern = /\\[a-zA-Z]+\*?|\\\\|\\.|\s+|[\s\S]/g
  for (const match of source.matchAll(pattern)) {
    let token = match[0]
    // Only \operatorname* takes a star; after any other command it's its own token.
    if (token.endsWith("*") && token !== "\\operatorname*") {
      tokens.push(token.slice(0, -1), "*")
      continue
    }
    tokens.push(token)
  }
  return tokens
}

const ROW_ENVIRONMENTS = /^\\begin\{(align\*?|aligned|alignat\*?|gather\*?|gathered|split|eqnarray\*?|multline\*?|equation\*?)\}(?:\{[^}]*\})?([\s\S]*)\\end\{\1\}$/

/**
 * Display math as its rows: one line each, split at the \\ that end rows at the top level or in
 * an align-like environment around the whole formula. Alignment marks (&) are dropped.
 */
export function latexToLines(source: string): string[] {
  let body = source.trim()
  const wrapped = ROW_ENVIRONMENTS.exec(body)
  if (wrapped) body = wrapped[2]
  const rows: string[] = []
  let depth = 0
  let row = ""
  for (const match of body.matchAll(/\\begin\b|\\end\b|\\\\|\\.|[{}]|[^\\{}]+/g)) {
    const token = match[0]
    if (token === "{" || token === "\\begin") depth++
    else if (token === "}" || token === "\\end") depth--
    if (token === "\\\\" && depth === 0) {
      rows.push(row)
      row = ""
    } else row += token
  }
  rows.push(row)
  return rows
    .map((text) => latexToText(depth === 0 ? text.replace(/(^|[^\\])&/g, "$1") : text))
    .filter((text) => text)
}
