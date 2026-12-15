import '../../../test/setupDom'

import { expect, it, spyOn } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import client from '@/services/api/client'

import { SystemAnnouncementTargetsEditor } from './SystemAnnouncementTargetsEditor'

const systemId = '9007199254740993'
const organizationId = '9007199254740994'
const target = { type: 'group' as const, id: '9007199254740995', label: '工程群', available: true }

it('从群候选保存后回读新版，撤销后重新进入仍为空', async () => {
  const user = userEvent.setup()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let version = 1
  let targets: typeof target[] = []
  const get = spyOn(client, 'get').mockImplementation(async (_path, options) => {
    const payload = options?.params?.candidate_type === 'group'
      ? { items: [target], page: 1, total_pages: 1, total: 1, size: 10 }
      : { configuration_version: version, targets }
    return { data: { code: 0, payload } }
  })
  const post = spyOn(client, 'post').mockImplementation(async (_path, body) => {
    expect(body).toMatchObject({ expected_version: version })
    targets = (body as { targets: Array<{ id: string }> }).targets.length ? [target] : []
    version += 1
    return { data: { code: 0, payload: { configuration_version: version, targets } } }
  })
  function view() {
    return render(
      <QueryClientProvider client={queryClient}>
        <SystemAnnouncementTargetsEditor
          systemId={systemId} organizationId={organizationId} organizationLabel="试验企业" canWrite
        />
      </QueryClientProvider>,
    )
  }

  try {
    const editor = view()
    const checkbox = await editor.findByRole('checkbox', { name: target.label })
    await user.click(checkbox)
    await user.click(editor.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(editor.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true))
    expect(checkbox.getAttribute('aria-checked')).toBe('true')
    await user.click(checkbox)
    await user.click(editor.getByRole('button', { name: '保存' }))
    expect(post).toHaveBeenCalledTimes(2)
    editor.unmount()
    queryClient.clear()

    const reopened = view()
    expect((await reopened.findByRole('checkbox', { name: target.label })).getAttribute('aria-checked')).toBe('false')
    expect(reopened.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)
  } finally {
    cleanup()
    queryClient.clear()
    get.mockRestore()
    post.mockRestore()
  }
})

it('保存冲突后重载失败仍保留草稿，第二次重载才替换', async () => {
  const user = userEvent.setup()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let reads = 0
  const get = spyOn(client, 'get').mockImplementation(async (_path, options) => {
    if (options?.params?.candidate_type === 'group') {
      return { data: { code: 0, payload: { items: [target], page: 1, total_pages: 1, total: 1, size: 10 } } }
    }
    reads += 1
    if (reads === 2) throw new Error('offline')
    return { data: { code: 0, payload: { configuration_version: reads === 1 ? 4 : 5, targets: [] } } }
  })
  const post = spyOn(client, 'post').mockRejectedValue({ code: 409, msg: 'version_conflict' })

  try {
    const editor = render(
      <QueryClientProvider client={queryClient}>
        <SystemAnnouncementTargetsEditor
          systemId={systemId} organizationId={organizationId} organizationLabel="试验企业" canWrite
        />
      </QueryClientProvider>,
    )
    await user.click(await editor.findByRole('checkbox', { name: target.label }))
    await user.click(editor.getByRole('button', { name: '保存' }))
    const reload = await editor.findByRole('button', { name: '重新加载' })
    await user.click(reload)
    await editor.findByText('公告目标操作失败。')
    expect(editor.getByRole('checkbox', { name: target.label }).getAttribute('aria-checked')).toBe('true')
    expect(editor.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)
    expect(post).toHaveBeenCalledTimes(1)

    await user.click(reload)
    await waitFor(() => expect(editor.queryByText('公告目标操作失败。')).toBeNull())
    expect(editor.getByRole('checkbox', { name: target.label }).getAttribute('aria-checked')).toBe('false')
  } finally {
    cleanup()
    queryClient.clear()
    get.mockRestore()
    post.mockRestore()
  }
})
