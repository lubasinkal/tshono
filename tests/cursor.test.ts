import { test, expect } from 'bun:test'
import { makeCursor, pageSize, paginate, parseCursor } from '../server/utils/cursor'
import { indexJobs, toJobDoc, type IndexableJob } from '../server/utils/typesense'

test('cursor round-trips and rejects junk', () => {
  const c = makeCursor('2026-01-02 03:04:05.123456+00', 'abc')
  expect(parseCursor(c)).toEqual({ t: '2026-01-02 03:04:05.123456+00', id: 'abc' })
  expect(parseCursor('not-base64-json')).toBeNull()
  expect(parseCursor(undefined)).toBeNull()
})

test('paginate trims the probe row and sets nextCursor only when more exist', () => {
  const rows = [1, 2, 3].map((n) => ({ cursorT: `t${n}`, cursorId: `i${n}` }))
  const a = paginate(rows, 2)
  expect(a.page).toHaveLength(2)
  expect(parseCursor(a.nextCursor)).toEqual({ t: 't2', id: 'i2' })
  expect(paginate(rows.slice(0, 2), 2).nextCursor).toBeNull()
  expect(pageSize('9999')).toBe(100)
  expect(pageSize('x')).toBe(20)
})

const job = (n: number, featured: string | null): IndexableJob => ({
  id: `u${n}`, source: 'employer', external_id: null, title: 't', company: 'c', sector: 's',
  location: 'l', occupation: null, employment_type: null, vacancies: 1, work_mode: null,
  education_level: null, salary_min: null, salary_max: null, salary_period: null,
  contract_months: null, district: null, min_years: 0, closing: null, blurb: '', content: '',
  apply_url: '', posted_at: new Date(), featured_until: featured,
})

test('a lapsed featured boost indexes as 0', () => {
  expect(toJobDoc(job(1, '2000-01-01T00:00:00Z')).featured_until).toBe(0)
})

test('indexJobs reports per-job success in input order', async () => {
  const realFetch = globalThis.fetch
  process.env.TYPESENSE_ADMIN_KEY = 'k'
  globalThis.fetch = (async () =>
    new Response('{"success":true}\n{"success":false}', { status: 200 })) as typeof fetch
  try {
    expect(await indexJobs([job(1, null), job(2, null)])).toEqual([true, false])
  } finally {
    globalThis.fetch = realFetch
  }
})
