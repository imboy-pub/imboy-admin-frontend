import { expect, it, spyOn } from 'bun:test'

import client from '@/services/api/client'

import { getAnnouncementTargets, updateAnnouncementTargets } from './announcementTargetsPublic'

const scope = { systemId: '9007199254740993', organizationId: '9007199254740994' }
const path = '/enterprise/integration/systems/9007199254740993/organizations/9007199254740994/announcement-targets'
const allowed = { permissions: ['enterprise_business:write'], idempotencyKey: 'announce-config-fixture' }

it('读取配置及以加载版本清空目标，返回新版权威快照', async () => {
  const get = spyOn(client, 'get').mockResolvedValue({
    data: { code: 0, payload: { configuration_version: 6, targets: [] } },
  })
  const post = spyOn(client, 'post').mockResolvedValue({
    data: { code: 0, payload: { configuration_version: 7, targets: [] } },
  })
  try {
    const snapshot = await getAnnouncementTargets(scope)
    const result = await updateAnnouncementTargets(scope, { expectedVersion: snapshot.version, targets: [] }, allowed)
    expect(get.mock.calls).toEqual([[path]])
    expect(post.mock.calls).toEqual([[path, { expected_version: 6, targets: [] }, {
      headers: { 'Idempotency-Key': 'announce-config-fixture' },
    }]])
    expect(result).toEqual({ outcome: 'saved', snapshot: { version: 7, targets: [] } })
  } finally {
    get.mockRestore()
    post.mockRestore()
  }
})

it('只读账号和错误组织目标在发请求前被拒绝', async () => {
  const post = spyOn(client, 'post').mockResolvedValue({})
  try {
    await expect(updateAnnouncementTargets(scope, { expectedVersion: 6, targets: [] }, {
      permissions: ['enterprise_business:read'],
    })).rejects.toThrow()
    await expect(updateAnnouncementTargets(scope, {
      expectedVersion: 6,
      targets: [{ type: 'organization', id: '8' }],
    }, allowed)).rejects.toThrow()
    await expect(updateAnnouncementTargets(scope, {
      expectedVersion: 6,
      targets: Array.from({ length: 201 }, (_, index) => ({ type: 'group', id: String(index + 1) })),
    }, allowed)).rejects.toThrow('Too many announcement targets')
    expect(post).not.toHaveBeenCalled()
  } finally {
    post.mockRestore()
  }
})

it('版本冲突只写一次并返回冲突给表单', async () => {
  const post = spyOn(client, 'post').mockRejectedValue({ code: 409, msg: 'version_conflict' })
  try {
    expect(await updateAnnouncementTargets(scope, { expectedVersion: 6, targets: [] }, allowed))
      .toEqual({ outcome: 'conflict' })
    expect(post).toHaveBeenCalledTimes(1)
  } finally {
    post.mockRestore()
  }
})
