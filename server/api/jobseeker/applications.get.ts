import { pool } from '~~/lib/db'
import { publicJobId } from '~~/shared/job'

// The signed-in jobseeker's applications, newest first, with enough job detail
// to link back to the role.
export default defineEventHandler(async (event) => {
  const session = await requireJobseeker(event)
  const q = getQuery(event)
  const limit = pageSize(q.limit, 100)
  const cur = parseCursor(q.cursor)
  const { rows } = await pool.query(
    `select a.id, a.status, a.note, a.created_at as "createdAt",
            j.title, coalesce(j.company, o.name) as company, j.closing,
            j.source, j.external_id, j.status as "jobStatus", j.id as "jobUuid",
            a.created_at::text as "cursorT", a.id::text as "cursorId"
       from applications a
       join jobs j on j.id = a.job_id
       left join organization o on o.id = j.organization_id
      where a.user_id = $1
        and ($2::timestamptz is null or (a.created_at, a.id) < ($2::timestamptz, $3::uuid))
      order by a.created_at desc, a.id desc
      limit $4`,
    [session.user.id, cur?.t ?? null, cur?.id ?? null, limit + 1],
  )
  const { page, nextCursor } = paginate(rows, limit)
  return {
    nextCursor,
    applications: page.map(({ jobUuid, source, external_id, cursorT, cursorId, ...row }: any) => ({
      ...row,
      jobId: publicJobId({ id: jobUuid, source, external_id }),
    })),
  }
})
