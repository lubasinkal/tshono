import { pool } from '~~/lib/db'
import { APPLICATION_STATUSES, type ApplicationStatus } from '~~/shared/application'
import { toCsv } from '~~/shared/csv'

// Every application to this org's jobs in one list, optionally narrowed by job
// or status. `?format=csv` returns the same rows for spreadsheet screening.
export default defineEventHandler(async (event) => {
  const { org } = await requireEmployer(event)
  const q = getQuery(event)

  // Non-uuid input would make the ::uuid cast throw; treat it as no filter.
  const jobId = typeof q.jobId === 'string' && /^[0-9a-f-]{36}$/i.test(q.jobId) ? q.jobId : ''
  const status = APPLICATION_STATUSES.includes(q.status as ApplicationStatus)
    ? String(q.status)
    : ''

  const csvMode = q.format === 'csv'
  const limit = pageSize(q.limit, 50)
  const cur = parseCursor(q.cursor)

  const { rows: fetched } = await pool.query(
    `select a.id, a.status, a.note, a.created_at as "createdAt", a.user_id as "userId",
            coalesce(u.name, '') as name, coalesce(u.email, '') as email,
            p.headline, p.occupation, p.location, p.years, p.phone, p.skills,
            j.id as "jobId", j.title as "jobTitle",
            a.created_at::text as "cursorT", a.id::text as "cursorId"
       from applications a
       join jobs j on j.id = a.job_id
       left join "user" u on u.id = a.user_id
       left join jobseeker_profiles p on p.user_id = a.user_id
      where j.organization_id = $1
        and ($2 = '' or a.job_id = $2::uuid)
        and ($3 = '' or a.status = $3)
        and ($4::timestamptz is null or (a.created_at, a.id) < ($4::timestamptz, $5::uuid))
      order by a.created_at desc, a.id desc
      limit $6`,
    // The spreadsheet export is the whole filtered set, not one page.
    [org.id, jobId, status, cur?.t ?? null, cur?.id ?? null, csvMode ? null : limit + 1],
  )

  if (!csvMode) {
    const { page, nextCursor } = paginate(fetched, limit)
    // Later pages only need rows; the job picker is sent with the first one.
    const jobs = cur
      ? []
      : (await pool.query('select id, title from jobs where organization_id = $1 order by posted_at desc', [org.id])).rows
    return { applicants: page.map(({ cursorT, cursorId, ...a }: any) => a), jobs, nextCursor }
  }
  const rows = fetched

  const csv = toCsv([
    ['name', 'email', 'phone', 'job', 'status', 'applied', 'location', 'occupation', 'years', 'headline', 'skills', 'note'],
    ...rows.map((r: any) => [
      r.name, r.email, r.phone, r.jobTitle, r.status, String(r.createdAt).slice(0, 10),
      r.location, r.occupation, r.years, r.headline, r.skills, r.note,
    ]),
  ])
  setResponseHeaders(event, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="tshono-applicants-${new Date().toISOString().slice(0, 10)}.csv"`,
  })
  return '\uFEFF' + csv
})
