// Server-side writer for the public search index. The admin key never leaves the
// server: the browser keeps using the scoped search-only key.

// Relative on purpose: scripts/reindex.ts runs under bun, where the ~ aliases
// are not resolved.
import { publicJobId } from '../../shared/job'

function host(): string {
  const raw = process.env.TYPESENSE_URL || process.env.NUXT_PUBLIC_SEARCH_HOST || 'ts.lubasiverse.com'
  return raw.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

function key(): string {
  return process.env.TYPESENSE_ADMIN_KEY || process.env.TYPESENSE_API_KEY || ''
}

export interface IndexableJob {
  id: string
  source: 'employer' | 'scraper'
  external_id: string | null
  title: string
  company: string | null
  sector: string
  location: string
  occupation: string | null
  employment_type: string | null
  vacancies: number
  work_mode: string | null
  education_level: string | null
  salary_min: number | null
  salary_max: number | null
  salary_period: string | null
  contract_months: number | null
  district: string | null
  min_years: number
  closing: string | null
  blurb: string
  content: string
  responsibilities?: string | null
  requirements?: string | null
  apply_instructions?: string | null
  apply_url: string
  posted_at: Date | string
  featured_until?: Date | string | null
}

export function toJobDoc(job: IndexableJob) {
  const posted = new Date(job.posted_at).getTime() / 1000
  return {
    // Id comes from shared/job so URLs and index documents cannot diverge.
    id: publicJobId(job),
    title: job.title,
    company: job.company ?? '',
    sector: job.sector,
    location: job.location,
    occupation: job.occupation ?? '',
    employment_type: job.employment_type ?? '',
    vacancies: job.vacancies,
    work_mode: job.work_mode ?? '',
    education_level: job.education_level ?? '',
    salary_min: job.salary_min ?? 0,
    salary_max: job.salary_max ?? 0,
    salary_period: job.salary_period ?? '',
    contract_months: job.contract_months ?? 0,
    district: job.district ?? '',
    blurb: job.blurb.slice(0, 300),
    content: job.content,
    responsibilities: job.responsibilities ?? '',
    requirements: job.requirements ?? '',
    apply_instructions: job.apply_instructions ?? '',
    url: job.apply_url,
    closing: job.closing ?? '',
    posted: Math.floor(posted),
    min_years: job.min_years,
    // Only an active boost is written; a past timestamp still sorts above 0.
    featured_until:
      job.featured_until && new Date(job.featured_until).getTime() > Date.now()
        ? Math.floor(new Date(job.featured_until).getTime() / 1000)
        : 0,
  }
}

export async function indexJob(job: IndexableJob): Promise<boolean> {
  if (!key()) return false
  const res = await fetch(`https://${host()}/collections/jobs/documents?action=upsert`, {
    method: 'POST',
    headers: { 'X-TYPESENSE-API-KEY': key(), 'content-type': 'application/json' },
    body: JSON.stringify(toJobDoc(job)),
  })
  if (!res.ok) throw new Error(`typesense upsert ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return true
}

// One /import call for many jobs. Resolves to per-job success, in input order;
// a failed line never hides the others. Throws only when the call itself fails.
export async function indexJobs(jobs: IndexableJob[]): Promise<boolean[]> {
  if (!key() || !jobs.length) return jobs.map(() => false)
  const res = await fetch(`https://${host()}/collections/jobs/documents/import?action=upsert`, {
    method: 'POST',
    headers: { 'X-TYPESENSE-API-KEY': key(), 'content-type': 'text/plain' },
    body: jobs.map((j) => JSON.stringify(toJobDoc(j))).join('\n'),
  })
  if (!res.ok) throw new Error(`typesense import ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const lines = (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l))
  return jobs.map((_, i) => lines[i]?.success === true)
}

// Takes the public document id (publicJobId), not a Postgres id.
export async function unindexJob(publicId: string): Promise<void> {
  if (!key()) return
  const res = await fetch(`https://${host()}/collections/jobs/documents/${encodeURIComponent(publicId)}`, {
    method: 'DELETE',
    headers: { 'X-TYPESENSE-API-KEY': key() },
  })
  if (!res.ok && res.status !== 404) {
    throw new Error(`typesense delete ${res.status}: ${(await res.text()).slice(0, 200)}`)
  }
}
