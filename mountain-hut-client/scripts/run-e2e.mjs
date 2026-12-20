// MH-276: run Playwright shards against independently seeded application stacks.
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, rm, readFile, copyFile } from 'node:fs/promises'
import { openSync, closeSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const client = fileURLToPath(new URL('../', import.meta.url))
const server = resolve(client, '../mountain-hut-server')
const args = process.argv.slice(2)
const windows = process.platform === 'win32'
const windowsSystemDirectory = 'C:\\Windows\\System32'
const windowsTaskkill = join(windowsSystemDirectory, 'taskkill.exe')
const npmCli = process.env.npm_execpath
const diagnosticDir = join(client, 'test-results', 'server-logs')
const children = new Set()
let interrupted = false

// Playwright positional arguments are file filters; option values are not.
const valueOptions = new Set([
  '--grep', '-g', '--grep-invert', '--project', '--timeout', '--global-timeout',
  '--retries', '--repeat-each', '--max-failures', '--browser', '--trace',
  '--test-list', '--test-list-invert', '--ui-host', '--ui-port',
])
function hasFileFilter(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') return i + 1 < argv.length
    if (valueOptions.has(arg)) { i++; continue }
    if (!arg.startsWith('-')) return true
  }
  return false
}
const defaultShards = windows || hasFileFilter(args)
  ? 1
  : process.platform === 'darwin' ? 4 : 2

const shardCount = Number(process.env.E2E_SHARDS ?? defaultShards)

if (!npmCli) throw new Error('Run through npm: npm run test:e2e')
if (!Number.isInteger(shardCount) || shardCount < 1 || shardCount > 4) {
  throw new Error('E2E_SHARDS must be an integer between 1 and 4')
}
if (args.some(arg => /^(-j|-c)(=|\d|$)|^--(workers|shard|fully-parallel|output|reporter|config)(=|$)/.test(arg))) {
  throw new Error('The isolated runner owns workers, sharding, output and config. Use test:e2e:external for custom configuration.')
}

const alive = service => !service.exited && service.child.pid !== undefined

async function stop(service, signal = 'SIGTERM') {
  const { child, label } = service
  if (!child.pid) return
  try {
    if (!windows) {
      process.kill(-child.pid, signal)
    } else if (alive(service)) {
      // Windows has no POSIX process-group signals. Kill the full tree.
      await new Promise((resolve, reject) => {
        const killer = spawn(windowsTaskkill, ['/PID', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
          env: {
            ...process.env,
            PATH: windowsSystemDirectory,
            Path: windowsSystemDirectory,
          },
        })
        killer.once('error', reject)
        killer.once('exit', code => {
          if (code === 0 || !alive(service)) resolve()
          else reject(new Error(`taskkill exited with ${code}`))
        })
      })
    }
  } catch (error) {
    if (error.code !== 'ESRCH') {
      console.warn(`${label} cleanup (${signal}): ${error.message}`)
    }
  }
}

function launch(cwd, env, commandArgs, label, kind, stdio = 'pipe') {
  if (interrupted) throw new Error('E2E execution interrupted')
  const child = spawn(process.execPath, commandArgs, {
    cwd, env, stdio: stdio === 'pipe' ? ['ignore', 'pipe', 'pipe'] : stdio,
    detached: !windows, windowsHide: true,
  })
  const service = { child, label, kind, exited: false }
  children.add(service)
  // Prefix local output by line, but preserve GitHub Actions reporter commands.
  for (const [stream, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    if (!stream) continue
    if (process.env.CI) stream.pipe(output, { end: false })
    else createInterface({ input: stream }).on('line', line => output.write(`${label} ${line}\n`))
  }
  service.done = new Promise((resolve, reject) => {
    child.once('error', error => { service.exited = true; reject(error) })
    child.once('exit', () => { service.exited = true })
    // close also waits for the child's output streams to be drained.
    child.once('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)))
  })
  service.done.catch(() => {})
  return service
}

async function waitForExit(service, milliseconds) {
  let timer
  try {
    return await Promise.race([
      service.done.then(() => true, () => true),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), milliseconds) }),
    ])
  } finally { clearTimeout(timer) }
}

function shutdown(service, graceful = false) {
  if (!service) return Promise.resolve()
  // A signal handler and a finally block can request cleanup concurrently.
  service.cleanup ??= (async () => {
    try {
      if (alive(service)) {
        // Playwright is a direct child, not hidden behind npm or a shell.
        // On Windows a console Ctrl+C is delivered to the attached children;
        // give Playwright time to react before using taskkill as a fallback.
        if (graceful && service.kind === 'playwright') {
          if (!windows) await stop(service, 'SIGINT')
          await waitForExit(service, 10_000)
        }
        if (alive(service)) await stop(service)
        await waitForExit(service, 3000)
      }
      if (!windows || alive(service)) await stop(service, 'SIGKILL')
      if (!await waitForExit(service, 3000)) {
        console.warn(`${service.label} process did not exit after cleanup`)
      }
    } catch (error) {
      console.warn(`${service.label} cleanup: ${error.message}`)
    } finally { children.delete(service) }
  })()
  return service.cleanup
}

function interrupt() {
  if (interrupted) return
  interrupted = true
  // Keep the application alive while Playwright closes browser contexts.
  // Each shard's finally block then stops its Vite and backend explicitly.
  for (const service of children) {
    if (service.kind === 'playwright' || service.kind === 'setup') {
      void shutdown(service, true)
    }
  }
}
process.on('SIGINT', interrupt)
process.on('SIGTERM', interrupt)

async function run(cwd, env, commandArgs, label, kind = 'setup') {
  const service = launch(cwd, env, commandArgs, label, kind)
  try {
    const code = await service.done
    if (code !== 0 || interrupted) throw new Error(`${kind} exited with ${code}${interrupted ? ' (interrupted)' : ''}`)
  } finally { await shutdown(service) }
}

async function reservePort() {
  const listener = createServer()
  await new Promise((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(0, '0.0.0.0', resolve)
  })
  return listener
}

// Require evidence that OUR child bound its port, not merely an HTTP answer
// from a process that happened to claim the released reservation first.
async function waitForServer(service, url, log, listening) {
  const end = Date.now() + 30_000
  while (!interrupted && Date.now() < end) {
    if (!alive(service)) throw new Error(`${service.kind} exited before becoming ready`)
    try {
      const output = await readFile(log, 'utf8')
      if (listening(output)) {
        const response = await fetch(`${url}/api/v1/auth/me`, {
          signal: AbortSignal.timeout(1000), redirect: 'manual',
        })
        if (response.status === 401 &&
            response.headers.get('content-type')?.includes('application/json')) {
          const body = await response.json()
          if (body?.error === 'Not authenticated' && alive(service)) return
        } else {
          await response.body?.cancel()
        }
      }
    } catch { /* not ready */ }
    await delay(200)
  }
  throw new Error(`${service.kind} did not become ready${interrupted ? ' (interrupted)' : ''}`)
}

function startLogged(cwd, env, commandArgs, label, kind, log) {
  const fd = openSync(log, 'w')
  try { return launch(cwd, env, commandArgs, label, kind, ['ignore', fd, fd]) }
  finally { closeSync(fd) }
}

async function saveLog(log, name, label) {
  try {
    await copyFile(log, join(diagnosticDir, name))
    for (const line of (await readFile(log, 'utf8')).split('\n').slice(-35)) {
      if (line) console.error(`${label} ${line}`)
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`${label} diagnostics: ${error.message}`)
  }
}

async function shard(id, ports) {
  const dir = await mkdtemp(join(tmpdir(), `mountain-hut-e2e-${id}-`))
  const backendLog = join(dir, 'server.log')
  const frontendLog = join(dir, 'vite.log')
  const backend = `http://127.0.0.1:${ports.backend}`
  const frontend = `http://127.0.0.1:${ports.frontend}`
  const label = `[shard ${id}/${shardCount}]`
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(ports.backend),
    DB_FILE_NAME: pathToFileURL(join(dir, 'test.db')).href,
    APP_URL: frontend,
    SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025', SMTP_SECURE: 'false',
    SMTP_USER: '', SMTP_PASS: '', MAIL_REPLY_TO: '',
    MAIL_FROM_NAME: 'Mountain Hut E2E', MAIL_FROM_ADDRESS: 'booking@mountain-hut.test',
    VITE_API_URL: '/api/v1',
    E2E_BACKEND_URL: backend,
    E2E_CLIENT_PORT: String(ports.frontend),
    E2E_VITE_CACHE_DIR: join(dir, 'vite-cache'),
    E2E_SHARD_ID: String(id),
    NO_COLOR: '1',
  }
  let backendService, frontendService
  const started = Date.now()
  try {
    console.log(`${label} initializing isolated database`)
    await run(server, env, [npmCli, 'run', 'db:init'], label)
    await run(server, env, [npmCli, 'run', 'db:seed', '--', '--e2e'], label)
    backendService = startLogged(server, env, ['--import', 'tsx', 'src/server.ts'], label, 'backend', backendLog)
    await waitForServer(backendService, backend, backendLog, output =>
      output.split('\n').some(line => {
        try {
          const entry = JSON.parse(line)
          return entry.pid === backendService.child.pid &&
            /^Server listening at http:\/\//.test(entry.msg) &&
            entry.msg.endsWith(`:${ports.backend}`)
        } catch { return false }
      }))
    frontendService = startLogged(client, env, [
      join(client, 'node_modules', 'vite', 'bin', 'vite.js'),
      '--host', '127.0.0.1', '--port', String(ports.frontend), '--strictPort',
    ], label, 'vite', frontendLog)
    await waitForServer(frontendService, frontend, frontendLog, output =>
      output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').includes(`${frontend}/`))
    if (!alive(backendService)) throw new Error('Backend exited before Playwright started')
    console.log(`${label} application ready; running Playwright`)
    await run(client, env, [
      join(client, 'node_modules', '@playwright', 'test', 'cli.js'),
      'test', '--workers=1', `--shard=${id}/${shardCount}`, ...args,
    ], label, 'playwright')
    if (!alive(backendService) || !alive(frontendService)) throw new Error('Application exited during Playwright execution')
    console.log(`${label} passed in ${((Date.now() - started) / 1000).toFixed(1)}s`)
  } catch (error) {
    console.error(`${label} failed:`, error.message)
    await Promise.all([shutdown(frontendService), shutdown(backendService)])
    await saveLog(backendLog, `shard-${id}.log`, label)
    await saveLog(frontendLog, `shard-${id}-vite.log`, label)
    throw error
  } finally {
    await Promise.all([shutdown(frontendService), shutdown(backendService)])
    try { await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }) }
    catch (error) { console.warn(`${label} temporary directory cleanup: ${error.message}`) }
  }
}

const started = Date.now()
const reservations = []
try {
  await rm(diagnosticDir, { recursive: true, force: true })
  await mkdir(diagnosticDir, { recursive: true })
  for (let i = 0; i < shardCount * 2; i++) reservations.push(await reservePort())
  const ports = Array.from({ length: shardCount }, (_, i) => ({
    backend: reservations[2 * i].address().port,
    frontend: reservations[2 * i + 1].address().port,
  }))
  await Promise.all(reservations.map(listener => new Promise(resolve => listener.close(resolve))))
  const results = await Promise.allSettled(ports.map((pair, i) => shard(i + 1, pair)))
  const failures = results.filter(result => result.status === 'rejected')
  console.log(`E2E: ${shardCount - failures.length}/${shardCount} shards passed in ${((Date.now() - started) / 1000).toFixed(1)}s (including setup)`)
  process.exitCode = interrupted ? 130 : failures.length ? 1 : 0
} finally {
  for (const listener of reservations) if (listener.listening) listener.close()
  await Promise.all([...children].map(service => shutdown(service, interrupted)))
  process.off('SIGINT', interrupt)
  process.off('SIGTERM', interrupt)
}
