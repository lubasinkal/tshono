// Turns plain text into typed segments so the UI can render real anchors
// without ever using v-html on scraped/employer-supplied text.
export type LinkSegment =
  | { kind: 'text'; text: string }
  | { kind: 'url'; text: string; href: string }
  | { kind: 'email'; text: string; href: string }
  | { kind: 'phone'; text: string; href: string }

// A common TLD allowlist keeps file names (main.css, og.jpg) and decimal
// numbers out of the link detector while still catching bare domains in job
// copy, e.g. "firstrand.wd3.myworkdayjobs.com".
const TLD = 'com|org|net|edu|gov|int|mil|info|biz|name|pro|aero|asia|cat|coop|jobs|mobi|museum|tel|travel|xyz|online|site|tech|store|club|space|website|dev|app|ai|io|me|tv|cc|us|uk|za|bw|na|zm|zw|mw|sz|ls|de|fr|nl|au|ca|in|eu|ch|se|no|fi|dk|it|es|pt|br|mx|ng|ke|eg|cn|jp|kr|sg|hk|nz|ru|ua|pl|tr|id|my|th|vn|ph|pk|bd|il|ae|sa|qa'

// Scraped copy often carries "label (https://full.url)" — the indexer keeps
// the anchor label and its href that way. Match the pair first so the label
// becomes one link to the exact target instead of two noisy links.
const LABEL_URL =
  `((?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\\.(?:${TLD}))|[A-Za-z][A-Za-z0-9 ]{0,60})\\s*\\(((?:https?:\\/\\/|www\\.)[^\\s<>"')]+)\\)`

// Order matters: a labelled URL is consumed before its label or target can be
// linkified separately, a URL before its inner "www." or digits can be
// mistaken for a phone, an email before its domain and digits, and a domain
// before its digits can be mistaken for a phone.
const TOKEN_RE = new RegExp(
  `(${LABEL_URL}`
  + `|https?:\\/\\/[^\\s<>"']+|www\\.[^\\s<>"']+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}`
  + `|[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?(?:\\.[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?)*\\.(?:${TLD})(?![A-Z0-9-])`
  + `|\\+?\\d[\\d ().-]{5,}\\d)`,
  'gi',
)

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

    const labelled = raw.match(/^(.+?)\s*\(((?:https?:\/\/|www\.)[^)]+)\)$/i)
    if (labelled) {
      const label = labelled[1]!.trim()
      if (label && label.length <= 80) segment = { kind: 'url', text: label, href: externalHref(labelled[2]!) }
    } else if (/^(https?:\/\/|www\.)/i.test(raw)) {
      token = trimUrl(raw)
      if (token.length < 8) continue
      segment = { kind: 'url', text: token, href: externalHref(token) }
    } else if (raw.includes('@')) {
      token = raw.replace(/[.,;:!?]+$/, '')
      segment = { kind: 'email', text: token, href: `mailto:${token}` }
    } else if (/[A-Za-z]/i.test(raw)) {
      token = trimUrl(raw)
      if (/[A-Za-z]/i.test(token)) segment = { kind: 'url', text: token, href: externalHref(token) }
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
