import fs from 'node:fs'

const reservedPorts = new Set(['4323', '15432', '9800', '9801', '9706', '3900', '3901', '63603', '15447', '4369'])

export function ownedE2eConfig(env: NodeJS.ProcessEnv) {
  function key(name: string, rule: RegExp): string {
    const value = env[name]
    if (!value || !rule.test(value)) throw new Error(name + ' 缺失或不符合隔离测试格式')
    return value
  }
  function port(name: string): string {
    const value = key(name, /^[1-9][0-9]{3,4}$/)
    if (Number(value) > 65535 || reservedPorts.has(value)) {
      throw new Error(name + ' 不是可用的非保留测试端口')
    }
    return value
  }
  const project = key('E2E_RESOURCE_PROJECT', /^[a-z][a-z0-9_-]{7,63}$/)
  const owner = key('E2E_RESOURCE_OWNER', /^[a-f0-9]{16,64}$/)
  const pgId = key('E2E_PG_CONTAINER_ID', /^[a-f0-9]{64}$/)
  const garageId = key('E2E_GARAGE_CONTAINER_ID', /^[a-f0-9]{64}$/)
  const pgPort = port('E2E_PGPORT')
  const garagePort = port('E2E_GARAGE_PORT')
  const httpPort = port('E2E_HTTP_PORT')
  const epmdPort = port('E2E_EPMD_PORT')
  const epmdPid = key('E2E_EPMD_PID', /^[1-9][0-9]{0,9}$/)
  if (Number(epmdPid) > 2_147_483_647) throw new Error('E2E_EPMD_PID 无效')
  const pgSystemId = key('E2E_PG_SYSTEM_ID', /^[1-9][0-9]{9,20}$/)
  const database = key('E2E_DB', /^prodready_[a-z0-9_]{8,50}$/)
  const node = key('E2E_NODE_NAME', /^prodready_[a-z0-9_]{8,50}$/)
  const suffix = '_' + owner.slice(0, 8)
  if (!database.endsWith(suffix) || !node.endsWith(suffix)) {
    throw new Error('E2E_DB 和 E2E_NODE_NAME 必须带本次 owner 的八位后缀')
  }
  if (pgId === garageId || new Set([pgPort, garagePort, httpPort, epmdPort]).size !== 4) {
    throw new Error('PG、Garage、Backend、EPMD 的独占资源不得重叠')
  }
  if (env.E2E_PGHOST && env.E2E_PGHOST !== '127.0.0.1') {
    throw new Error('E2E_PGHOST 必须是 127.0.0.1')
  }
  return { project, owner, pgId, garageId, pgPort, garagePort, httpPort, epmdPort, epmdPid, pgSystemId, database, node }
}

export function isOwnedBinding(
  value: unknown,
  expected: {id: string; project: string; owner: string; hostPort: string; containerPort: string},
): boolean {
  if (!value || typeof value !== 'object') return false
  const c = value as {
    id?: string; project?: string; owner?: string; running?: boolean; health?: string;
    ports?: Record<string, Array<{ HostIp: string; HostPort: string }> | null>;
  }
  const mappings = c.ports?.[expected.containerPort + '/tcp']
  const published = Object.values(c.ports ?? {}).flatMap(v => v ?? [])
  return published.length === 1 && c.id === expected.id && c.project === expected.project && c.owner === expected.owner &&
    c.running === true && c.health === 'healthy' && Array.isArray(mappings) && mappings.length === 1 &&
    mappings[0]?.HostIp === '127.0.0.1' && mappings[0].HostPort === expected.hostPort
}

export function isReadyBackend(status: number, value: unknown, node: string): boolean {
  if (status !== 200 || !value || typeof value !== 'object') return false
  const c = value as { node?: string; status?: string; runtime?: string; db?: string; tsid?: string }
  return c.node === node + '@127.0.0.1' && c.status === 'ok' && c.runtime === 'ready' &&
    c.db === 'up' && c.tsid === 'ready'
}

/** Cross-check the process, its exact private cwd, and every listener on the dedicated port. */
export function isOwnedEpmd(
  witness: { listeners: string; cwd: string; process: string },
  expected: { pid: string; port: string; dir: string; uid: number },
): boolean {
  const lines = (s: string) => s.trimEnd().split('\n')
  const listeners = lines(witness.listeners)
  const names = listeners.filter(line => line.startsWith('n')).map(line => line.slice(1))
  const pids = listeners.filter(line => line.startsWith('p'))
  const loopback = '127.0.0.1:' + expected.port
  const allowed = [loopback, '[::1]:' + expected.port]
  const proc = witness.process.trim().match(/^(\d+)\s+(\S+)$/)
  return proc?.[1] === String(expected.uid) && /(^|\/)epmd$/.test(proc[2] ?? '') &&
    pids.length === 1 && pids[0] === 'p' + expected.pid &&
    names.includes(loopback) && names.every(name => allowed.includes(name)) &&
    lines(witness.cwd).join('\n') === 'p' + expected.pid + '\nfcwd\nn' + expected.dir
}

export function backendOwner(topology: ReturnType<typeof ownedE2eConfig>, dir: string, env: NodeJS.ProcessEnv) {
  return JSON.stringify({
    topology, dir: fs.realpathSync(dir), epmdDir: env.E2E_EPMD_DIR,
    journalDir: env.E2E_JOURNAL_DIR, bucket: env.E2E_GARAGE_BUCKET,
  })
}

export function claimBackend(file: string, record: string): void {
  fs.writeFileSync(file, record, { mode: 0o600, flag: 'wx' })
}

export function matchesBackend(file: string, record: string): boolean {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true &&
    fs.readFileSync(file, 'utf8') === record
}
