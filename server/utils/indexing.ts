// Postgres <-> Typesense upkeep that runs on a clock rather than on a request.
// Relative imports: scripts/expire-jobs.ts runs under bun, where ~ aliases are
// not resolved.
import { pool } from '../../lib/db'
import { publicJobId } from '../../shared/job'
import { indexJobs, unindexJob, type IndexableJob } from './typesense'

type Row = IndexableJob & { id: string }

// Batch index + stamp indexed_at. Never throws: the rows are saved either way
// and the dashboard shows the ones that did not make it as not yet indexed.
export async function tryIndexMany(jobs: Row[]): Promise<number> {
  let ok = 0
  for (let i = 0; i < jobs.length; i += 200) {
    const chunk = jobs.slice(i, i + 200)
    try {
      const results = await indexJobs(chunk)
      const ids = chunk.filter((_, n) => results[n]).map((j) => j.id)
      if (ids.length) await pool.query('update jobs set indexed_at = now() where id = any($1::uuid[])', [ids])
      ok += ids.length
    } catch (e) {
      console.error('typesense batch index failed', (e as Error).message)
    }
  }
  return ok
}

// Keeps the index honest as time passes. Idempotent, so overlapping runs from
// several instances are harmless.
//  1. Live jobs past their closing date (UTC) are unindexed, then closed.
//  2. Jobs whose featured boost lapsed are re-indexed: the document stores
//     featured_until as a frozen number, so an expired boost would keep ranking first.
export async function expireJobs() {
  const { rows } = await pool.query(
    `select id, source, external_id from jobs
      where status = 'live' and closing < (now() at time zone 'utc')::date`,
  )
  // Unindex first: closed-but-searchable is the worse failure. Ones that fail
  // stay live and are retried on the next run.
  const settled = await Promise.allSettled(rows.map((j) => unindexJob(publicJobId(j))))
  const done = rows.filter((_, i) => settled[i]!.status === 'fulfilled').map((j) => j.id)
  settled.forEach((s, i) => {
    if (s.status === 'rejected') console.error('unindex failed', rows[i]!.id, (s.reason as Error).message)
  })
  if (done.length) {
    await pool.query(
      `update jobs set status = 'closed', closed_at = now(), updated_at = now()
        where id = any($1::uuid[]) and status = 'live'`,
      [done],
    )
  }

  // Indexed before the boost ended => the document still carries the boost.
  const lapsed = await pool.query<Row>(
    `select * from jobs
      where status = 'live' and featured_until < now()
        and (indexed_at is null or indexed_at < featured_until)`,
  )
  const unboosted = await tryIndexMany(lapsed.rows)
  return { closed: done.length, expired: rows.length, unboosted, lapsed: lapsed.rows.length }
}
