// Manual run of the job upkeep (the same task Nitro schedules hourly):
// bun run jobs:expire
import { pool } from '../lib/db'
import { expireJobs } from '../server/utils/indexing'

try {
  console.log(await expireJobs())
} finally {
  await pool.end()
}
