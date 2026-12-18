// Turns plain text into typed segments so the UI can render real anchors
// without ever using v-html on scraped/employer-supplied text.
export type LinkSegment =
  | { kind: 'text'; text: string }
  | { kind: 'url'; text: string; href: string }
  | { kind: 'email'; text: string; href: string }
  | { kind: 'phone'; text: string; href: string }

// Order matters: a URL is consumed before its inner "www." or digits can be
// mistaken for a phone, and an email before its digits can be either.
const TOKEN_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\+?\d[\d ().-]{5,}\d)/gi

function trimUrl(raw: string): string {
  return raw.replace(/[.,;:!?)\]}"']+$/g, '')
}

function isPhone(raw: string): boolean {
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 8 || digits.length > 15) return false
  if (raw.trim().startsWith('+')) return true
  if (digits.startsWith('0')) return digits.length >= 9 && digits.length <= 12
  // Botswana mobile numbers are eight digits starting with 7.
  return digits.length === 8 && /^7\d/.test(digits)
}

export function telHref(raw: string): string {
  const plus = raw.trim().startsWith('+') ? '+' : ''
  return `tel:${plus}${raw.replace(/\D/g, '')}`
}

// External values arrive from forms and scrapers with or without a scheme.
// A bare "example.co.bw" in an href would resolve as a relative path.
export function externalHref(value: string): string {
  const v = (value ?? '').trim()
  if (!v) return ''
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return v
  return `https://${v}`
}

export function linkify(input: string): LinkSegment[] {
  const text = input ?? ''
  const out: LinkSegment[] = []
  let last = 0

  for (const m of text.matchAll(TOKEN_RE)) {
    const raw = m[0]
    const start = m.index ?? 0
    // Never linkify a token embedded in a word (ids, filenames, etc.).
    if (start > 0 && /[A-Za-z0-9]/.test(text[start - 1]!)) continue

    let token = raw
    let segment: LinkSegment | null = null

    if (/^(https?:\/\/|www\.)/i.test(raw)) {
      token = trimUrl(raw)
      if (token.length < 8) continue
      segment = { kind: 'url', text: token, href: externalHref(token) }
    } else if (raw.includes('@')) {
      token = raw.replace(/[.,;:!?]+$/, '')
      segment = { kind: 'email', text: token, href: `mailto:${token}` }
    } else {
      token = raw.replace(/[.,;:!?)\]}"']+$/g, '')
      if (isPhone(token)) segment = { kind: 'phone', text: token, href: telHref(token) }
    }

    if (!segment) continue
    if (start > last) out.push({ kind: 'text', text: text.slice(last, start) })
    out.push(segment)
    last = start + token.length
  }

  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}
