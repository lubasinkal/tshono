// Typesense Load Test Script
// Sends ~10k requests to measure throughput/latency under load.
// Runs against a throwaway collection cloned from the live jobs schema and drops
// it afterwards, so the real collection is never modified.
// Usage: bun run scripts/load-test-typesense.ts (loads .env.production automatically)

import { readFileSync } from 'fs'

// Load .env.production
try {
  const envContent = readFileSync('.env.production', 'utf-8')
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim()
    if (trimmed && !trimmed.startsWith('#')) {
      const [key, ...valueParts] = trimmed.split('=')
      if (key && valueParts.length > 0) {
        process.env[key.trim()] = valueParts.join('=').trim()
      }
    }
  }
} catch (e) {
  console.warn('Could not load .env.production:', e)
}

import { toJobDoc, type IndexableJob } from '../server/utils/typesense'

// Configuration
const TOTAL_REQUESTS = 10_000
const CONCURRENCY = 20 // Reduced from 50 to avoid overwhelming the server
const BATCH_SIZE = 100 // For bulk operations
const FETCH_TIMEOUT_MS = 30_000 // 30 second timeout per request

// Typesense config from environment
const HOST = (process.env.TYPESENSE_URL || process.env.NUXT_PUBLIC_SEARCH_HOST || 'ts.lubasiverse.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/$/, '')
const ADMIN_KEY = process.env.TYPESENSE_ADMIN_KEY || process.env.TYPESENSE_API_KEY || ''
const SEARCH_KEY = process.env.NUXT_PUBLIC_SEARCH_KEY || ''
const SOURCE_COLLECTION = process.env.NUXT_PUBLIC_SEARCH_COLLECTION || 'jobs'
// Override with LOAD_TEST_COLLECTION if needed; never allow the live collection.
const TEST_COLLECTION = process.env.LOAD_TEST_COLLECTION || `${SOURCE_COLLECTION}_loadtest`

if (!ADMIN_KEY) {
  console.error('❌ No Typesense admin key in env (TYPESENSE_ADMIN_KEY or TYPESENSE_API_KEY)')
  process.exit(1)
}
if (TEST_COLLECTION === SOURCE_COLLECTION) {
  console.error('❌ LOAD_TEST_COLLECTION must differ from the live collection')
  process.exit(1)
}

const ROOT_URL = `https://${HOST}`
const BASE_URL = `${ROOT_URL}/collections/${TEST_COLLECTION}`
const ADMIN_HEADERS = { 'X-TYPESENSE-API-KEY': ADMIN_KEY, 'content-type': 'application/json' }
let searchHeaders = { 'X-TYPESENSE-API-KEY': SEARCH_KEY, 'content-type': 'application/json' }
let tempKeyId: number | null = null
let tempCollectionCreated = false
const RUN_ID = `loadtest-${Date.now()}`

// Performance tracking
interface RequestResult {
  latencyMs: number
  status: number
  success: boolean
  error?: string
}

const results: RequestResult[] = []
let activeRequests = 0

async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// Fetch with timeout
async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timeoutId)
  }
}

// Generate test documents
function generateTestJobs(count: number, prefix: string): IndexableJob[] {
  const sectors = ['Technology', 'Healthcare', 'Finance', 'Education', 'Retail', 'Manufacturing', 'Hospitality']
  const locations = ['London', 'Manchester', 'Birmingham', 'Glasgow', 'Liverpool', 'Leeds', 'Edinburgh']
  const employmentTypes = ['full-time', 'part-time', 'contract', 'temporary']
  const workModes = ['remote', 'hybrid', 'onsite']

  return Array.from({ length: count }, (_, i) => ({
    id: `${RUN_ID}-${prefix}-${i}`,
    source: 'scraper' as const,
    external_id: `${RUN_ID}-${prefix}-${i}`,
    title: `Test Job ${i}`,
    company: `Company ${i % 100}`,
    sector: sectors[i % sectors.length],
    location: locations[i % locations.length],
    occupation: 'Software Engineer',
    employment_type: employmentTypes[i % employmentTypes.length],
    vacancies: 1,
    work_mode: workModes[i % workModes.length],
    education_level: 'Bachelor',
    salary_min: 40000,
    salary_max: 80000,
    salary_period: 'yearly',
    contract_months: 12,
    district: 'Central',
    min_years: 2,
    closing: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    blurb: `Test job description ${i}`.repeat(10),
    content: `Full job content for test job ${i}`.repeat(20),
    responsibilities: 'Test responsibilities',
    requirements: 'Test requirements',
    apply_instructions: 'Apply online',
    apply_url: `https://example.com/apply/${i}`,
    posted_at: new Date(),
    featured_until: null,
  }))
}

// Test 1: Search API (using search-only key)
async function testSearch(query: string, requestNum: number): Promise<RequestResult> {
  const start = performance.now()
  activeRequests++

  try {
    const url = `${BASE_URL}/documents/search?q=${encodeURIComponent(query)}&query_by=title,company,content&per_page=10`
    const res = await fetchWithTimeout(url, { method: 'GET', headers: searchHeaders }, FETCH_TIMEOUT_MS)
    const latencyMs = performance.now() - start
    const errorText = res.ok ? undefined : (await res.text().catch(() => '')).slice(0, 200)

    return {
      latencyMs,
      status: res.status,
      success: res.ok,
      error: errorText,
    }
  } catch (error) {
    const latencyMs = performance.now() - start
    const errorMsg = error instanceof Error ? error.message : String(error)
    return {
      latencyMs,
      status: error instanceof Error && error.name === 'AbortError' ? 408 : 0,
      success: false,
      error: errorMsg.slice(0, 200),
    }
  } finally {
    activeRequests--
  }
}

// Test 2: Bulk import (using admin key)
async function testBulkImport(jobs: IndexableJob[], requestNum: number): Promise<RequestResult> {
  const start = performance.now()
  activeRequests++

  try {
    const docs = jobs.map(toJobDoc)
    const res = await fetchWithTimeout(`${BASE_URL}/documents/import?action=upsert`, {
      method: 'POST',
      headers: { 'X-TYPESENSE-API-KEY': ADMIN_KEY, 'content-type': 'text/plain' },
      body: docs.map(d => JSON.stringify(d)).join('\n'),
    }, FETCH_TIMEOUT_MS)
    const latencyMs = performance.now() - start
    const text = await res.text()
    const lines = text.split('\n').filter(Boolean).map(l => JSON.parse(l))
    const successCount = lines.filter(l => l.success).length

    return {
      latencyMs,
      status: res.status,
      success: res.ok && successCount === jobs.length,
      error: res.ok ? undefined : text.slice(0, 200),
    }
  } catch (error) {
    const latencyMs = performance.now() - start
    const errorMsg = error instanceof Error ? error.message : String(error)
    return {
      latencyMs,
      status: error instanceof Error && error.name === 'AbortError' ? 408 : 0,
      success: false,
      error: errorMsg.slice(0, 200),
    }
  } finally {
    activeRequests--
  }
}

// Test 3: Single document upsert
async function testSingleUpsert(job: IndexableJob, requestNum: number): Promise<RequestResult> {
  const start = performance.now()
  activeRequests++

  try {
    const res = await fetchWithTimeout(`${BASE_URL}/documents?action=upsert`, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: JSON.stringify(toJobDoc(job)),
    }, FETCH_TIMEOUT_MS)
    const latencyMs = performance.now() - start

    return {
      latencyMs,
      status: res.status,
      success: res.ok,
      error: res.ok ? undefined : (await res.text().catch(() => '')).slice(0, 200),
    }
  } catch (error) {
    const latencyMs = performance.now() - start
    const errorMsg = error instanceof Error ? error.message : String(error)
    return {
      latencyMs,
      status: error instanceof Error && error.name === 'AbortError' ? 408 : 0,
      success: false,
      error: errorMsg.slice(0, 200),
    }
  } finally {
    activeRequests--
  }
}

// Test 4: Collection health/stats
async function testCollectionStats(requestNum: number): Promise<RequestResult> {
  const start = performance.now()
  activeRequests++

  try {
    const res = await fetchWithTimeout(`https://${HOST}/collections/${TEST_COLLECTION}`, {
      method: 'GET',
      headers: ADMIN_HEADERS,
    }, FETCH_TIMEOUT_MS)
    const latencyMs = performance.now() - start

    return {
      latencyMs,
      status: res.status,
      success: res.ok,
      error: res.ok ? undefined : (await res.text().catch(() => '')).slice(0, 200),
    }
  } catch (error) {
    const latencyMs = performance.now() - start
    const errorMsg = error instanceof Error ? error.message : String(error)
    return {
      latencyMs,
      status: error instanceof Error && error.name === 'AbortError' ? 408 : 0,
      success: false,
      error: errorMsg.slice(0, 200),
    }
  } finally {
    activeRequests--
  }
}

// Worker function for concurrent execution
async function runWorker(
  taskFn: () => Promise<RequestResult>,
  taskCount: number,
  delayMs: number = 0
): Promise<void> {
  for (let i = 0; i < taskCount; i++) {
    // Throttle to maintain target concurrency
    while (activeRequests >= CONCURRENCY) {
      await sleep(10)
    }

    const task = taskFn()
    task.then(result => {
      results.push(result)
    })

    if (delayMs > 0) await sleep(delayMs)
  }
  // Wait for all pending tasks to complete
  while (activeRequests > 0) {
    await sleep(50)
  }
}

let globalStartTime = 0

function printProgress(label: string, completed: number, total: number) {
  const pct = ((completed / total) * 100).toFixed(1)
  const elapsed = (performance.now() - globalStartTime) / 1000
  const rate = completed / elapsed
  const successful = results.filter(r => r.success).length
  process.stdout.write(`\r${label}: ${completed}/${total} (${pct}%) | ${rate.toFixed(1)} req/s | ${successful} ok | ${elapsed.toFixed(1)}s`)
}

function printSummary(label: string, testResults: RequestResult[]) {
  if (testResults.length === 0) return

  const successful = testResults.filter(r => r.success)
  const failed = testResults.filter(r => !r.success)
  const latencies = successful.map(r => r.latencyMs).sort((a, b) => a - b)

  const sum = latencies.reduce((a, b) => a + b, 0)
  const avg = sum / latencies.length
  const p50 = latencies[Math.floor(latencies.length * 0.5)]
  const p90 = latencies[Math.floor(latencies.length * 0.9)]
  const p95 = latencies[Math.floor(latencies.length * 0.95)]
  const p99 = latencies[Math.floor(latencies.length * 0.99)]
  const min = latencies[0]
  const max = latencies[latencies.length - 1]

  const elapsed = (performance.now() - globalStartTime) / 1000
  const throughput = testResults.length / elapsed

  console.log(`\n  ${label} Results:`)
  console.log(`    Total: ${testResults.length} | Success: ${successful.length} | Failed: ${failed.length}`)
  console.log(`    Throughput: ${throughput.toFixed(1)} req/s`)
  console.log(`    Latency (ms): min=${min.toFixed(1)} avg=${avg.toFixed(1)} p50=${p50.toFixed(1)} p90=${p90.toFixed(1)} p95=${p95.toFixed(1)} p99=${p99.toFixed(1)} max=${max.toFixed(1)}`)

  if (failed.length > 0) {
    const errors = failed.map(f => f.error).filter(Boolean)
    const uniqueErrors = [...new Set(errors)].slice(0, 5)
    console.log(`    Errors: ${uniqueErrors.join('; ')}`)
  }
}

function printOverallSummary(allResults: RequestResult[]) {
  const successful = allResults.filter(r => r.success)
  const failed = allResults.filter(r => !r.success)
  const latencies = successful.map(r => r.latencyMs).sort((a, b) => a - b)

  const sum = latencies.reduce((a, b) => a + b, 0)
  const avg = sum / latencies.length
  const p50 = latencies[Math.floor(latencies.length * 0.5)]
  const p90 = latencies[Math.floor(latencies.length * 0.9)]
  const p95 = latencies[Math.floor(latencies.length * 0.95)]
  const p99 = latencies[Math.floor(latencies.length * 0.99)]
  const min = latencies[0]
  const max = latencies[latencies.length - 1]

  const actualElapsed = (performance.now() - globalStartTime) / 1000
  const throughput = allResults.length / actualElapsed

  console.log(`\n  Overall (${allResults.length} requests):`)
  console.log(`    Success Rate: ${((successful.length / allResults.length) * 100).toFixed(2)}%`)
  console.log(`    Throughput: ${throughput.toFixed(1)} req/s`)
  console.log(`    Latency (ms): min=${min.toFixed(1)} avg=${avg.toFixed(1)} p50=${p50.toFixed(1)} p90=${p90.toFixed(1)} p95=${p95.toFixed(1)} p99=${p99.toFixed(1)} max=${max.toFixed(1)}`)
  console.log(`    Errors: ${failed.length}`)

  // Error breakdown
  if (failed.length > 0) {
    const errorCounts = new Map<string, number>()
    failed.forEach(f => {
      const err = f.error || `HTTP ${f.status}`
      errorCounts.set(err, (errorCounts.get(err) || 0) + 1)
    })
    console.log('    Error Breakdown:')
    for (const [err, count] of errorCounts.entries()) {
      console.log(`      ${count}x: ${err.slice(0, 120)}`)
    }
  }
}

// Remove any leftover test collection, then clone the live schema into it.
async function setupTestCollection() {
  const del = await fetchWithTimeout(`${ROOT_URL}/collections/${TEST_COLLECTION}`, {
    method: 'DELETE',
    headers: ADMIN_HEADERS,
  }, 10000)
  if (!del.ok && del.status !== 404) {
    throw new Error(`could not clear old test collection: ${del.status} ${await del.text()}`)
  }

  const schemaRes = await fetchWithTimeout(`${ROOT_URL}/collections/${SOURCE_COLLECTION}`, {
    method: 'GET',
    headers: ADMIN_HEADERS,
  }, 10000)
  if (!schemaRes.ok) {
    throw new Error(`could not read ${SOURCE_COLLECTION} schema: ${schemaRes.status} ${await schemaRes.text()}`)
  }
  const source = await schemaRes.json()
  const fieldKeys = [
    'name', 'type', 'facet', 'optional', 'index', 'sort', 'infix', 'locale',
    'stem', 'store', 'truncate_len', 'range_index', 'stem_dictionary',
  ]
  const fields = (source.fields as Record<string, unknown>[]).map((f) => {
    const out: Record<string, unknown> = {}
    for (const k of fieldKeys) if (f[k] !== undefined) out[k] = f[k]
    return out
  })
  const body = {
    name: TEST_COLLECTION,
    fields,
    default_sorting_field: source.default_sorting_field,
    enable_nested_fields: source.enable_nested_fields ?? false,
    symbols_to_index: source.symbols_to_index ?? [],
    token_separators: source.token_separators ?? [],
  }
  const createRes = await fetchWithTimeout(`${ROOT_URL}/collections`, {
    method: 'POST',
    headers: ADMIN_HEADERS,
    body: JSON.stringify(body),
  }, 30000)
  if (!createRes.ok) {
    throw new Error(`could not create test collection: ${createRes.status} ${await createRes.text()}`)
  }
  tempCollectionCreated = true
  console.log(`🧪 Isolated test collection: ${TEST_COLLECTION}`)
}

// A temporary search-only key scoped to the throwaway collection mirrors the
// browser's key without granting access to the live collection.
async function createTempSearchKey() {
  const res = await fetchWithTimeout(`${ROOT_URL}/keys`, {
    method: 'POST',
    headers: ADMIN_HEADERS,
    body: JSON.stringify({
      description: `load test ${RUN_ID}`,
      actions: ['documents:search'],
      collections: [TEST_COLLECTION],
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    }),
  }, 10000)
  if (!res.ok) {
    throw new Error(`could not create temp search key: ${res.status} ${await res.text()}`)
  }
  const key = await res.json()
  tempKeyId = key.id
  searchHeaders = { 'X-TYPESENSE-API-KEY': key.value, 'content-type': 'application/json' }
}

async function cleanupLoadTest() {
  if (tempKeyId !== null) {
    try {
      const res = await fetchWithTimeout(`${ROOT_URL}/keys/${tempKeyId}`, {
        method: 'DELETE',
        headers: ADMIN_HEADERS,
      }, 10000)
      if (!res.ok && res.status !== 404) console.error(`  key cleanup failed: ${res.status}`)
    } catch (error) {
      console.error(`  key cleanup error: ${error}`)
    }
  }
  if (tempCollectionCreated) {
    try {
      const res = await fetchWithTimeout(`${ROOT_URL}/collections/${TEST_COLLECTION}`, {
        method: 'DELETE',
        headers: ADMIN_HEADERS,
      }, 10000)
      if (res.ok) console.log(`  Dropped ${TEST_COLLECTION}`)
      else console.error(`  collection cleanup failed: ${res.status} ${await res.text()}`)
    } catch (error) {
      console.error(`  collection cleanup error: ${error}`)
    }
  }
}

async function main() {
  console.log('🚀 Typesense Load Test')
  console.log('=======================')
  console.log(`Host: ${HOST}`)
  console.log(`Source schema: ${SOURCE_COLLECTION}`)
  console.log(`Throwaway collection: ${TEST_COLLECTION}`)
  console.log(`Total Operations: ${TOTAL_REQUESTS}`)
  console.log(`Concurrency: ${CONCURRENCY}`)
  console.log(`Timeout: ${FETCH_TIMEOUT_MS}ms`)
  console.log('')

  // Verify connection first
  console.log('🔍 Verifying connection...')
  const healthCheck = await fetchWithTimeout(`${ROOT_URL}/health`, { method: 'GET' }, 10000)
  if (!healthCheck.ok) {
    console.error('❌ Typesense health check failed:', healthCheck.status)
    process.exit(1)
  }
  console.log('✅ Typesense is reachable')

  try {
    console.log('🔧 Setting up isolated test collection...')
    await setupTestCollection()
    await createTempSearchKey()

    console.log('🌱 Seeding test collection...')
    const seedJobs = generateTestJobs(1000, 'seed')
    for (let i = 0; i < seedJobs.length; i += BATCH_SIZE) {
      const chunk = seedJobs.slice(i, i + BATCH_SIZE)
      const seedResult = await testBulkImport(chunk, 0)
      if (!seedResult.success) {
        throw new Error(`seed import failed: ${seedResult.status} ${seedResult.error ?? ''}`)
      }
    }
    const statsRes = await fetchWithTimeout(BASE_URL, { headers: ADMIN_HEADERS }, 10000)
    if (statsRes.ok) {
      const stats = await statsRes.json()
      console.log(`📊 Test collection seeded with ${stats.num_documents} documents`)
    }

    // ============================================
    // TEST 1: Search Load Test (read-heavy)
    // ============================================
    console.log('\n📋 TEST 1: Search API Load Test')
    console.log('--------------------------------')

    const searchQueries = [
      'software engineer',
      'remote',
      'london',
      'full-time',
      'senior developer',
      'python',
      'javascript',
      'react',
      'aws',
      'kubernetes',
    ]

    globalStartTime = performance.now()
    results.length = 0
    activeRequests = 0

    const searchTaskCount = Math.floor(TOTAL_REQUESTS * 0.6) // 60% search
    const searchesPerQuery = Math.ceil(searchTaskCount / searchQueries.length)

    const searchPromises = searchQueries.map(query =>
      runWorker(
        () => testSearch(query, results.length),
        searchesPerQuery,
        2 // Small delay between requests
      )
    )

    // Wait for all search tasks to complete
    while (results.length < searchTaskCount) {
      printProgress('Search', results.length, searchTaskCount)
      await sleep(100)
    }
    await Promise.all(searchPromises)

    const searchResults = results.slice(0, searchTaskCount)
    printSummary('Search', searchResults)

    // ============================================
    // TEST 2: Single Document Upsert (write-heavy)
    // ============================================
    console.log('\n📋 TEST 2: Single Document Upsert Load Test')
    console.log('--------------------------------------------')

    const upsertJobs = generateTestJobs(Math.floor(TOTAL_REQUESTS * 0.2), 'single') // 20% single upserts

    globalStartTime = performance.now()
    results.length = 0
    activeRequests = 0

    const upsertPromises = runWorker(
      () => testSingleUpsert(upsertJobs[results.length % upsertJobs.length], results.length),
      upsertJobs.length,
      5
    )

    while (results.length < upsertJobs.length) {
      printProgress('Upsert', results.length, upsertJobs.length)
      await sleep(100)
    }
    await upsertPromises

    const upsertResults = results.slice(0, upsertJobs.length)
    printSummary('Single Upsert', upsertResults)

    // ============================================
    // TEST 3: Bulk Import (batch writes)
    // ============================================
    console.log('\n📋 TEST 3: Bulk Import Load Test')
    console.log('---------------------------------')

    const bulkJobCount = Math.floor(TOTAL_REQUESTS * 0.2) // 20% bulk (but each batch = 100 docs)
    const batchCount = Math.ceil(bulkJobCount / BATCH_SIZE)
    const bulkJobs = generateTestJobs(batchCount * BATCH_SIZE, 'bulk')

    globalStartTime = performance.now()
    results.length = 0
    activeRequests = 0

    const bulkPromises = runWorker(
      () => {
        const batchStart = (results.length * BATCH_SIZE) % bulkJobs.length
        const batch = bulkJobs.slice(batchStart, batchStart + BATCH_SIZE)
        return testBulkImport(batch, results.length)
      },
      batchCount,
      10
    )

    while (results.length < batchCount) {
      printProgress('Bulk Import', results.length, batchCount)
      await sleep(200)
    }
    await bulkPromises

    const bulkResults = results.slice(0, batchCount)
    printSummary('Bulk Import', bulkResults)

    // ============================================
    // TEST 4: Collection Stats (admin API)
    // ============================================
    console.log('\n📋 TEST 4: Collection Stats API Load Test')
    console.log('------------------------------------------')

    const statsTaskCount = 100 // Just 100 stats calls

    globalStartTime = performance.now()
    results.length = 0
    activeRequests = 0

    const statsPromises = runWorker(
      () => testCollectionStats(results.length),
      statsTaskCount,
      20
    )

    while (results.length < statsTaskCount) {
      printProgress('Stats', results.length, statsTaskCount)
      await sleep(50)
    }
    await statsPromises

    const statsResults = results.slice(0, statsTaskCount)
    printSummary('Collection Stats', statsResults)

    // ============================================
    // FINAL SUMMARY
    // ============================================
    console.log('\n\n📊 FINAL SUMMARY')
    console.log('================')

    const allResults = [...searchResults, ...upsertResults, ...bulkResults, ...statsResults]
    printOverallSummary(allResults)
  } finally {
    console.log('\n🧹 Cleaning up load test resources...')
    await cleanupLoadTest()
  }

  console.log('\n✅ Load test complete!')
}

// Run the test
main().catch(err => {
  console.error('\n❌ Load test failed:', err)
  process.exit(1)
})