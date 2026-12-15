import '../../../test/setupDom'

import { afterEach, expect, it, mock } from 'bun:test'
import { cleanup, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'

import type { AnnouncementTarget } from '../api/announcementTargetDiscovery'
import { SystemAnnouncementTargetsForm } from './SystemAnnouncementTargetsForm'

afterEach(cleanup)

const archived = { type: 'group', id: '9007199254740993', label: '旧群', available: false } satisfies AnnouncementTarget
const target = { type: 'group', id: '9007199254740994', label: '项目群', available: true } satisfies AnnouncementTarget
const labels = { legend: '公告目标', save: '保存', reload: '重新加载', conflict: '版本冲突', failed: '操作失败' }

it('读权限只允许查看当前目标', () => {
  const view = render(<SystemAnnouncementTargetsForm
    organizationId="1" systemId="2"
    snapshot={{ version: 3, targets: [archived] }}
    candidates={[target]}
    canWrite={false}
    labels={labels}
    onReload={async () => {}}
    onSave={async () => 'saved'}
  />)
  const current = view.getByRole('checkbox', { name: '旧群' })
  expect(current.getAttribute('aria-checked')).toBe('true')
  expect(current.hasAttribute('disabled')).toBe(true)
  expect(view.getByRole('checkbox', { name: '项目群' }).hasAttribute('disabled')).toBe(true)
  expect(view.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)
})

it('已保存的不可用目标必须先取消，候选不会重新标为可用', async () => {
  const user = userEvent.setup()
  const save = mock(async (_draft: unknown) => 'saved' as const)
  const view = render(<SystemAnnouncementTargetsForm
    organizationId="1" systemId="2"
    snapshot={{ version: 3, targets: [archived] }}
    candidates={[{ ...archived, available: true }, target]}
    canWrite
    labels={labels}
    onReload={async () => {}}
    onSave={save}
  />)
  await user.click(view.getByRole('checkbox', { name: target.label }))
  const saveButton = view.getByRole('button', { name: '保存' })
  expect(saveButton.hasAttribute('disabled')).toBe(true)
  await user.click(view.getByRole('checkbox', { name: archived.label }))
  await user.click(saveButton)
  expect(save).toHaveBeenCalledWith({
    expectedVersion: 3,
    targets: [{ type: target.type, id: target.id }],
  })
})

it('保留分页外选项并在版本冲突后等待显式重载', async () => {
  const user = userEvent.setup()
  const save = mock(async (_draft: unknown) => 'conflict' as const)
  function Host() {
    const [version, setVersion] = useState(3)
    const [candidates, setCandidates] = useState<AnnouncementTarget[]>([target])
    return <>
      <button onClick={() => setCandidates([])}>下一页</button>
      <SystemAnnouncementTargetsForm
        organizationId="1" systemId="2"
        snapshot={{ version, targets: [archived] }}
        candidates={candidates}
        canWrite
        labels={labels}
        onReload={async () => setVersion(4)}
        onSave={save}
      />
    </>
  }

  const view = render(<Host />)
  await user.click(view.getByRole('checkbox', { name: '项目群' }))
  await user.click(view.getByRole('button', { name: '下一页' }))
  await user.click(view.getByRole('checkbox', { name: '旧群' }))
  expect(view.getByRole('checkbox', { name: '旧群' }).hasAttribute('disabled')).toBe(true)

  const button = view.getByRole('button', { name: '保存' })
  await user.click(button)
  expect(save.mock.calls).toEqual([[{
    expectedVersion: 3,
    targets: [{ type: 'group', id: target.id }],
  }]])
  expect(view.getByRole('alert').textContent).toBe('版本冲突')
  await user.click(button)
  expect(save).toHaveBeenCalledTimes(1)

  await user.click(view.getByRole('button', { name: '重新加载' }))
  expect(view.queryByRole('alert')).toBeNull()
  expect(view.queryByRole('checkbox', { name: '项目群' })).toBeNull()
  expect(view.getByRole('checkbox', { name: '旧群' }).getAttribute('aria-checked')).toBe('true')
})

it('同版本切换系统时清除上一系统草稿', async () => {
  const user = userEvent.setup()
  const save = mock(async () => 'saved' as const)
  const props = {
    organizationId: '1',
    snapshot: { version: 3, targets: [] },
    candidates: [target],
    canWrite: true,
    labels,
    onReload: async () => {},
    onSave: save,
  }
  const view = render(<SystemAnnouncementTargetsForm {...props} systemId="2" />)
  await user.click(view.getByRole('checkbox', { name: '项目群' }))
  view.rerender(<SystemAnnouncementTargetsForm {...props} systemId="3" />)
  expect(view.getByRole('checkbox', { name: '项目群' }).getAttribute('aria-checked')).toBe('false')
  await user.click(view.getByRole('button', { name: '保存' }))
  expect(save).toHaveBeenCalledTimes(0)
})

it('候选明确失效后无法保存新增目标，仍可移除该选择', async () => {
  const user = userEvent.setup()
  const save = mock(async () => 'saved' as const)
  const props = {
    organizationId: '1',
    systemId: '2',
    snapshot: { version: 3, targets: [] },
    canWrite: true,
    labels,
    onReload: async () => {},
    onSave: save,
  }
  const view = render(<SystemAnnouncementTargetsForm {...props} candidates={[target]} />)
  await user.click(view.getByRole('checkbox', { name: '项目群' }))
  const unavailable = { ...target, available: false }
  view.rerender(<SystemAnnouncementTargetsForm {...props} candidates={[unavailable]} />)
  expect(view.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)
  view.rerender(<SystemAnnouncementTargetsForm {...props} candidates={[]} />)
  const saveButton = view.getByRole('button', { name: '保存' })
  expect(saveButton.hasAttribute('disabled')).toBe(true)
  await user.click(saveButton)
  expect(save).toHaveBeenCalledTimes(0)
  view.rerender(<SystemAnnouncementTargetsForm {...props} candidates={[target]} />)
  expect(saveButton.hasAttribute('disabled')).toBe(false)
  view.rerender(<SystemAnnouncementTargetsForm {...props} candidates={[unavailable]} />)
  await user.click(view.getByRole('checkbox', { name: '项目群' }))
  expect(view.getByRole('checkbox', { name: '项目群' }).hasAttribute('disabled')).toBe(true)
  expect(save).toHaveBeenCalledTimes(0)
})

it('重载失败保留冲突和草稿，重试成功后恢复权威目标', async () => {
  const user = userEvent.setup()
  const save = mock(async () => 'conflict' as const)
  const reload = mock()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined)
  const view = render(<SystemAnnouncementTargetsForm
    organizationId="1" systemId="2"
    snapshot={{ version: 3, targets: [] }}
    candidates={[target]}
    canWrite
    labels={labels}
    onReload={reload}
    onSave={save}
  />)

  const option = view.getByRole('checkbox', { name: '项目群' })
  await user.click(option)
  await user.click(view.getByRole('button', { name: '保存' }))
  const reloadButton = view.getByRole('button', { name: '重新加载' })
  await user.click(reloadButton)
  expect(view.getAllByRole('alert').map((alert) => alert.textContent)).toEqual(['版本冲突', '操作失败'])
  expect(option.getAttribute('aria-checked')).toBe('true')
  expect(view.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)

  await user.click(reloadButton)
  expect(view.queryByRole('alert')).toBeNull()
  expect(option.getAttribute('aria-checked')).toBe('false')
  expect(reload).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenCalledTimes(1)
})
