// Turns the <table> in an HTML output (pandas DataFrames, mostly) into rows of cell text.

export interface HtmlTable {
  header: string[][] // rows from <thead>
  body: string[][]
  after: string // text after the table, such as "5 rows × 3 columns"
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " ", times: "×" }

export function decodeText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (whole, name: string) =>
      ENTITIES[name] ?? (name.startsWith("#") ? String.fromCodePoint(Number(name.slice(1))) : whole),
    )
    .replace(/\s+/g, " ")
    .trim()
}

function rowsOf(html: string): string[][] {
  const rows: string[][] = []
  for (const [, row] of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    rows.push([...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(([, cell]) => decodeText(cell)))
  }
  return rows
}

export function parseTable(html: string): HtmlTable | null {
  const table = /<table[\s\S]*?<\/table>/i.exec(html)
  if (!table) return null
  const head = /<thead[^>]*>([\s\S]*?)<\/thead>/i.exec(table[0])
  const body = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(table[0])
  const header = head ? rowsOf(head[1]) : []
  const rows = body ? rowsOf(body[1]) : rowsOf(table[0]).slice(header.length)
  if (!header.length && !rows.length) return null
  return { header, body: rows, after: decodeText(html.slice(table.index + table[0].length)) }
}
