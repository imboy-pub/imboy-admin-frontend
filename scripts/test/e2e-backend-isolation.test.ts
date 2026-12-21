import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'bun:test'
import { backendOwner, claimBackend, matchesBackend, isOwnedBinding, isOwnedEpmd, isReadyBackend, ownedE2eConfig } from '../lib/e2e-backend-isolation.mts'

const owner = 'a1b2c3d4a1b2c3d4'
const valid = {
  E2E_RESOURCE_PROJECT: 'imboy-owned-fixture',
  E2E_RESOURCE_OWNER: owner,
  E2E_PG_CONTAINER_ID: '1'.repeat(64),
  E2E_GARAGE_CONTAINER_ID: '2'.repeat(64),
  E2E_PGPORT: '43231',
  E2E_GARAGE_PORT: '43908',
  E2E_HTTP_PORT: '49821',
  E2E_EPMD_PORT: '49822',
  E2E_EPMD_PID: '18004',
  E2E_PG_SYSTEM_ID: '7624167537171000320',
  E2E_DB: 'prodready_fixture_a1b2c3d4',
  E2E_NODE_NAME: 'prodready_fixture_a1b2c3d4',
}

test('only explicit disjoint loopback fixture endpoints are admitted', () => {
  expect(ownedE2eConfig(valid).pgPort).toBe('43231')
  expect(() => ownedE2eConfig({})).toThrow('E2E_RESOURCE_PROJECT')
  expect(() => ownedE2eConfig({ ...valid, E2E_PGHOST: '192.0.2.10' })).toThrow('E2E_PGHOST')
  expect(() => ownedE2eConfig({ ...valid, E2E_PGPORT: '4323' })).toThrow('E2E_PGPORT')
  expect(() => ownedE2eConfig({ ...valid, E2E_GARAGE_PORT: '3900' })).toThrow('E2E_GARAGE_PORT')
  expect(() => ownedE2eConfig({ ...valid, E2E_EPMD_PORT: '4369' })).toThrow('E2E_EPMD_PORT')
  expect(() => ownedE2eConfig({ ...valid, E2E_EPMD_PORT: valid.E2E_HTTP_PORT })).toThrow('重叠')
  expect(() => ownedE2eConfig({ ...valid, E2E_EPMD_PID: '3000000000' })).toThrow('E2E_EPMD_PID')
  expect(() => ownedE2eConfig({ ...valid, E2E_HTTP_PORT: valid.E2E_PGPORT })).toThrow('重叠')
  expect(() => ownedE2eConfig({ ...valid, E2E_NODE_NAME: 'prodready_fixture_foreign' })).toThrow('后缀')
})

test('the immutable owner, health, and actual loopback port must all match', () => {
  const expected = { id: valid.E2E_PG_CONTAINER_ID, project: valid.E2E_RESOURCE_PROJECT, owner,
    hostPort: valid.E2E_PGPORT, containerPort: '5432' }
  const c = { id: expected.id, project: expected.project, owner, running: true, health: 'healthy',
    ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: expected.hostPort }] } }
  expect(isOwnedBinding(c, expected)).toBe(true)
  for (const bad of [
    { ...c, id: 'f'.repeat(64) }, { ...c, owner: 'foreign' }, { ...c, project: 'foreign' },
    { ...c, running: false }, { ...c, health: 'starting' }, { ...c, ports: {} },
    { ...c, ports: { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: expected.hostPort }] } },
    { ...c, ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '5432' }] } },
    { ...c, ports: { ...c.ports, '6432/tcp': [{ HostIp: '0.0.0.0', HostPort: '6432' }] } },
  ]) expect(isOwnedBinding(bad, expected)).toBe(false)
})

test('readiness requires HTTP 200 and this node, PG, TSID, and runtime', () => {
  const node = valid.E2E_NODE_NAME
  const body = { node: node + '@127.0.0.1', status: 'ok', runtime: 'ready', db: 'up', tsid: 'ready' }
  expect(isReadyBackend(200, body, node)).toBe(true)
  expect(isReadyBackend(503, body, node)).toBe(false)
  expect(isReadyBackend(200, { ...body, node: 'wrong@127.0.0.1' }, node)).toBe(false)
  expect(isReadyBackend(200, { ...body, runtime: 'degraded' }, node)).toBe(false)
  expect(isReadyBackend(200, { ...body, db: 'down' }, node)).toBe(false)
})

test('EPMD process, private directory, and all listeners must belong to this run', () => {
  const expected = { pid: '18004', port: '49822', dir: '/private/fixture/epmd_a1b2c3d4', uid: 501 }
  const witness = {
    listeners: 'p18004\nn127.0.0.1:49822\nn[::1]:49822\n',
    cwd: 'p18004\nfcwd\nn/private/fixture/epmd_a1b2c3d4\n',
    process: '501 /opt/homebrew/bin/epmd\n',
  }
  expect(isOwnedEpmd(witness, expected)).toBe(true)
  for (const bad of [
    { ...witness, listeners: 'p18004\nn*:49822\n' },
    { ...witness, listeners: 'p18004\nn[::1]:49822\n' },
    { ...witness, listeners: witness.listeners + 'p19000\nn127.0.0.1:49822\n' },
    { ...witness, listeners: witness.listeners.replaceAll('49822', '4369') },
    { ...witness, cwd: witness.cwd.replace('a1b2c3d4', 'other123') },
    { ...witness, cwd: witness.cwd.replace('18004', '19000') },
    { ...witness, process: '502 /opt/homebrew/bin/epmd\n' },
    { ...witness, process: '501 /opt/homebrew/bin/not-epmd\n' },
  ]) expect(isOwnedEpmd(bad, expected)).toBe(false)
})

test('exclusive startup preserves the first record and rejects dependency drift before seeding', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-owner-'))
  const file = path.join(dir, 'owner.json')
  const record = (changes: NodeJS.ProcessEnv = {}) => {
    const env = { ...valid, E2E_GARAGE_BUCKET: 'fixture', ...changes }
    return backendOwner(ownedE2eConfig(env), dir, env)
  }
  try {
    expect(matchesBackend(file, record())).toBe(false)
    claimBackend(file, record())
    expect(() => claimBackend(file, record({ E2E_HTTP_PORT: '49824' }))).toThrow('EEXIST')
    expect(matchesBackend(file, record())).toBe(true)
    for (const change of [
      { E2E_DB: 'prodready_other_a1b2c3d4' }, { E2E_PG_SYSTEM_ID: '7624167537171000321' },
      { E2E_GARAGE_CONTAINER_ID: '3'.repeat(64) }, { E2E_GARAGE_BUCKET: 'other' },
      { E2E_NODE_NAME: 'prodready_other_a1b2c3d4' }, { E2E_EPMD_PID: '18005' },
    ]) expect(matchesBackend(file, record(change))).toBe(false)
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
})
