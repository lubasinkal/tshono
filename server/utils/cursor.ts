// Keyset pagination. The cursor is (timestamp, id) of the last row served; the
// timestamp travels as the database's own text so microseconds survive (a JS
// Date would round to ms and skip or repeat rows).
export interface Cursor { t: string; id: string }

export function parseCursor(v: unknown): Cursor | null {
  if (typeof v !== 'string' || !v) return null
  try {
    const c = JSON.parse(Buffer.from(v, 'base64url').toString())
    return typeof c?.t === 'string' && typeof c?.id === 'string' ? c : null
  } catch {
    return null
  }
}

export const makeCursor = (t: string, id: string) =>
  Buffer.from(JSON.stringify({ t, id })).toString('base64url')

export function pageSize(v: unknown, def = 20, max = 100): number {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : def
}

// Rows were fetched with limit+1: the extra one only proves another page exists.
export function paginate<T extends { cursorT: string; cursorId: string }>(rows: T[], limit: number) {
  const more = rows.length > limit
  const page = more ? rows.slice(0, limit) : rows
  const last = page[page.length - 1]
  return { page, nextCursor: more && last ? makeCursor(last.cursorT, last.cursorId) : null }
}
