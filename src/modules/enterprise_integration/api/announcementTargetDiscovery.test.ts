import { expect, it, spyOn } from 'bun:test'

import client from '@/services/api/client'

import { discoverAnnouncementTargets } from './announcementTargetDiscovery'

const organizationId = '114255223532554240'
const systemId = '114255223532554239'
const scope = { systemId, organizationId }
const targetId = '114255223532554241'
const options = { page: 2, size: 10 }

it.each([
  ['group', '项目群'],
  ['channel', '项目频道'],
] as const)('发现 %s 目标时保留组织范围、TSID 和分页', async (type, label) => {
  const pagination = { page: 2, size: 10, total: 42, total_pages: 5 }
  const get = spyOn(client, 'get').mockResolvedValue({
    data: { code: 0, msg: 'ok', payload: { ...pagination, items: [{ id: targetId, type, label, available: true }] } },
  })
  try {
    expect(await discoverAnnouncementTargets(scope, type, options)).toEqual({
      ...pagination,
      items: [{ type, id: targetId, label, available: true }],
    })
    expect(get.mock.calls).toEqual([[`/enterprise/integration/systems/${systemId}/organizations/${organizationId}/announcement-targets`, {
      params: { ...options, candidate_type: type },
    }]])
  } finally {
    get.mockRestore()
  }
})

it.each(['', '0', 'invalid', '9223372036854775808'])('拒绝无效组织 ID %j，不调用列表', async (id) => {
  const get = spyOn(client, 'get').mockRejectedValue(new Error('unexpected network call'))
  try {
    await expect(discoverAnnouncementTargets({ ...scope, organizationId: id }, 'group', options)).rejects.toThrow('Invalid announcement target scope')
    expect(get).not.toHaveBeenCalled()
  } finally {
    get.mockRestore()
  }
})
