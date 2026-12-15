import { expect, it } from 'bun:test'

import { parseAnnouncementTargetSnapshot } from './announcementTargetSnapshot'

const org = '9007199254740993'
const group = { id: '9007199254740994', type: 'group', available: false, label: '已归档群' }
const snapshot = { configuration_version: 4, targets: [group] }

it('保留目标的 64 位 ID 及状态，允许空白名单', () => {
  expect(parseAnnouncementTargetSnapshot(snapshot, org)).toEqual({ version: 4, targets: [group] })
  expect(parseAnnouncementTargetSnapshot({ ...snapshot, targets: [] }, org)).toEqual({ version: 4, targets: [] })
})

it.each([
  { ...snapshot, configuration_version: 0 },
  { ...snapshot, targets: [group, group] },
  { ...snapshot, targets: [{ ...group, type: 'organization' }] },
  { ...snapshot, targets: [{ ...group, id: 9007199254740994 }] },
  { ...snapshot, targets: [{ ...group, secret: 'fake forbidden field' }] },
  { ...snapshot, targets: [{ ...group, body: 'fake forbidden field' }] },
])('拒绝不满足目标配置合同的快照 %#', (raw) => {
  expect(() => parseAnnouncementTargetSnapshot(raw, org)).toThrow()
})
