// Hourly (see nitro.scheduledTasks in nuxt.config.ts).
export default defineTask({
  meta: { name: 'jobs:expire', description: 'Close past-deadline jobs and drop lapsed featured boosts from search' },
  async run() {
    return { result: await expireJobs() }
  },
})
