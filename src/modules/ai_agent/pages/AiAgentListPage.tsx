import { useState, useMemo, useCallback, useRef, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useLegacyTable, getCoreRowModel, type LegacyColumnDef } from '@tanstack/react-table/legacy'
import { toast } from 'sonner'
import { Plus, Pencil, Power, Copy, Upload, Wallet } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  PageHeader,
  LoadingState,
  ErrorState,
  DataTable,
  DataTablePagination,
  ConfirmDialog,
  FilterBar,
} from '@/components/shared'
import { useListQueryState } from '@/hooks/useListQueryState'
import { getErrorMessage } from '@/lib/errorUtils'
import type { EntityId } from '@/types/common'
import { useAuthStore } from '@/stores/authStore'
import {
  getAiAgentList,
  getAiAgentDetail,
  createAiAgent,
  updateAiAgent,
  setAiAgentStatus,
  prepareAgentAvatar,
  previewAgentAvatar,
  publishAgentAvatar,
  clearAvatarUploadJournal,
  createAgentMandate,
  getAiRolePage,
  type AiAgentListItem,
  type AiAgentUpsertInput,
  type AiRoleListItem,
} from '../api/public'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { yuanToFen } from '@/lib/money'

const LIST_KEY = 'ai_agent'

interface AgentForm {
  user_id?: EntityId
  account: string
  nickname: string
  avatar: string
  avatar_object_key?: string
  avatar_client_upload_id?: string
  avatar_admin_id?: string
  provider: string
  model: string
  description: string
  visibility: 0 | 1
  category: string
  voice_id: string
  greeting: string
  role_id: string
  temperature: number
}

interface PendingAvatarPreview {
  objectKey: string
  clientUploadId: string
  adminId: string
  agentId?: string
}

const EMPTY_FORM: AgentForm = {
  account: '',
  nickname: '',
  avatar: '',
  provider: 'qianfan',
  model: '',
  description: '',
  visibility: 1,
  category: '',
  voice_id: '',
  greeting: '',
  role_id: '',
  temperature: 0.7,
}

export function AiAgentListPage() {
  const queryClient = useQueryClient()
  const { state: params, setState: setParams } = useListQueryState<{
    page: number
    size: number
    category: string
  }>({
    page: 1,
    size: 10,
    category: '',
  })
  const [categoryInput, setCategoryInput] = useState(params.category)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogMode, setDialogMode] = useState<'create' | 'edit'>('create')
  const [form, setForm] = useState<AgentForm>(EMPTY_FORM)
  const [statusConfirm, setStatusConfirm] = useState<AiAgentListItem | null>(null)
  // 受控支付授权（admin 应急入口，RBAC finance:write；敏感写操作 fail-closed）
  const { allowed: canMandate } = useAdminPermission({
    permission: 'finance:write',
    sensitive: true,
  })
  const [mandateAgent, setMandateAgent] = useState<AiAgentListItem | null>(null)
  const [mandateForm, setMandateForm] = useState({ maxAmount: '', maxTotal: '', expiresInDays: '7' })
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [avatarPendingConfirmation, setAvatarPendingConfirmation] = useState<PendingAvatarPreview | null>(null)
  const adminId = useAuthStore((state) => state.isAuthenticated ? state.admin?.id : undefined)
  // Garage 私桶裸 URL 直读 403：加载失败后回退本地 blob 预览，再失败降级占位符
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false)
  const [avatarFallbackUrl, setAvatarFallbackUrl] = useState<string | null>(null)
  const avatarObjectUrlRef = useRef<string | null>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const avatarUploadRef = useRef<AbortController | null>(null)

  const resetAvatarPreview = useCallback(() => {
    if (avatarObjectUrlRef.current) {
      URL.revokeObjectURL(avatarObjectUrlRef.current)
      avatarObjectUrlRef.current = null
    }
    setAvatarFallbackUrl(null)
    setAvatarLoadFailed(false)
    setAvatarPendingConfirmation(null)
  }, [])

  useEffect(
    () => () => {
      avatarUploadRef.current?.abort()
      avatarUploadRef.current = null
      if (avatarObjectUrlRef.current) URL.revokeObjectURL(avatarObjectUrlRef.current)
    },
    []
  )
  const { data: roleOptions = [] } = useQuery({
    queryKey: ['ai_agent_role_options'],
    queryFn: async (): Promise<AiRoleListItem[]> => {
      try {
        const page = await getAiRolePage({ page: 1, size: 100, status: 1 })
        return page.items
      } catch {
        return []
      }
    },
    staleTime: 30_000,
  })

  const requestParams = {
    page: params.page,
    size: params.size,
    category: params.category || undefined,
  }

  useEffect(() => {
    if (categoryInput === params.category) return
    const timer = window.setTimeout(() => {
      setParams({ page: 1, category: categoryInput })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [categoryInput, params.category, setParams])

  // params.category 变化（重置筛选等）时同步输入框（渲染期依据上一次值调整状态，避免 effect 内同步 setState）
  const [lastParamsCategory, setLastParamsCategory] = useState(params.category)
  if (lastParamsCategory !== params.category) {
    setLastParamsCategory(params.category)
    setCategoryInput(params.category)
  }

  const { data, isLoading, error, refetch, dataUpdatedAt } = useQuery({
    queryKey: [LIST_KEY, requestParams],
    queryFn: () => getAiAgentList(requestParams),
  })

  const rows = useMemo(() => data?.items ?? [], [data])

  const upsertMutation = useMutation({
    mutationFn: (input: AiAgentUpsertInput) =>
      input.user_id ? updateAiAgent(input) : createAiAgent(input),
    onSuccess: (_, input) => {
      if (input.avatar_client_upload_id) {
        try { clearAvatarUploadJournal(input.avatar_client_upload_id) } catch { /* 保留记录供下次清理 */ }
      }
      toast.success(dialogMode === 'create' ? 'AI 助手已创建' : 'AI 助手已更新')
      queryClient.invalidateQueries({ queryKey: [LIST_KEY] })
      resetAvatarPreview()
      setDialogOpen(false)
    },
    onError: (err: unknown) => toast.error(`保存失败: ${getErrorMessage(err)}`),
  })

  const statusMutation = useMutation({
    mutationFn: ({ userId, status }: { userId: EntityId; status: 0 | 1 }) =>
      setAiAgentStatus(userId, status),
    onSuccess: () => {
      toast.success('状态已更新')
      queryClient.invalidateQueries({ queryKey: [LIST_KEY] })
      setStatusConfirm(null)
    },
    onError: (err: unknown) => toast.error(`操作失败: ${getErrorMessage(err)}`),
  })

  const openMandate = useCallback((agent: AiAgentListItem) => {
    setMandateForm({ maxAmount: '', maxTotal: '', expiresInDays: '7' })
    setMandateAgent(agent)
  }, [])

  const mandateMutation = useMutation({
    mutationFn: (agent: AiAgentListItem) =>
      createAgentMandate({
        agent_uid: agent.user_id,
        max_amount_fen: yuanToFen(mandateForm.maxAmount),
        max_total_fen: yuanToFen(mandateForm.maxTotal),
        expires_in_secs: Math.round(Number(mandateForm.expiresInDays) * 86400),
      }),
    onSuccess: () => {
      toast.success('支付授权已创建（替换旧授权）')
      setMandateAgent(null)
    },
    onError: (err: unknown) => toast.error(`授权失败: ${getErrorMessage(err)}`),
  })

  const handleMandateSubmit = useCallback(() => {
    if (!mandateAgent) return
    const maxAmount = Number(mandateForm.maxAmount)
    const maxTotal = Number(mandateForm.maxTotal)
    if (!(maxAmount > 0) || !(maxTotal > 0)) {
      toast.error('单笔上限与周期累计上限必须为正数（元）')
      return
    }
    if (maxTotal < maxAmount) {
      toast.error('周期累计上限不能小于单笔上限')
      return
    }
    const days = Number(mandateForm.expiresInDays)
    if (!(days > 0)) {
      toast.error('有效期必须为正数（天）')
      return
    }
    mandateMutation.mutate(mandateAgent)
  }, [mandateAgent, mandateForm, mandateMutation])

  const openCreate = useCallback(() => {
    setDialogMode('create')
    setForm(EMPTY_FORM)
    resetAvatarPreview()
    setDialogOpen(true)
  }, [resetAvatarPreview])

  const openEdit = useCallback(async (row: AiAgentListItem) => {
    setDialogMode('edit')
    resetAvatarPreview()
    // 列表无 system_prompt 长文本，编辑前拉详情
    try {
      const detail = await getAiAgentDetail(row.user_id)
      setForm({
        user_id: row.user_id,
        account: '',
        nickname: row.nickname,
        avatar: row.avatar || '',
        provider: detail.provider,
        model: detail.model,
        description: detail.description,
        visibility: detail.visibility,
        category: detail.category ?? '',
        voice_id: detail.voice_id ?? '',
        greeting: detail.greeting ?? '',
        role_id: detail.role_id ?? '',
        temperature: detail.temperature ?? 0.7,
      })
      setDialogOpen(true)
    } catch (err) {
      toast.error(`加载助手详情失败: ${getErrorMessage(err)}`)
    }
  }, [resetAvatarPreview])

  const handleAvatarChange = useCallback(
    async (file: File | undefined) => {
      if (!file) return
      avatarUploadRef.current?.abort()
      resetAvatarPreview()
      const controller = new AbortController()
      avatarUploadRef.current = controller
      setAvatarUploading(true)
      const agentId = form.user_id ? String(form.user_id) : undefined
      try {
        // 先完成私有 winner，再通过服务端 preview mint 获取真实存储字节；
        // 不在上传阶段 publish，管理员确认后才发布公开头像。
        const prepared = await prepareAgentAvatar(file, {
          agentId,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        const previewBlob = await previewAgentAvatar(prepared.objectKey, agentId, {
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        const objectUrl = URL.createObjectURL(previewBlob)
        avatarObjectUrlRef.current = objectUrl
        setAvatarFallbackUrl(objectUrl)
        setAvatarLoadFailed(false)
        setAvatarPendingConfirmation({
          ...prepared,
          adminId: String(adminId ?? ''),
          agentId,
        })
        toast.success('头像预览已生成；确认后才会发布')
      } catch (err) {
        if (!controller.signal.aborted) toast.error(`头像上传或预览失败: ${getErrorMessage(err)}`)
      } finally {
        if (avatarUploadRef.current === controller) {
          avatarUploadRef.current = null
          setAvatarUploading(false)
        }
      }
    },
    [form.user_id, adminId, resetAvatarPreview],
  )

  const handleAvatarConfirm = useCallback(async () => {
    const pending = avatarPendingConfirmation
    if (!pending) return
    if (!adminId || pending.adminId !== String(adminId)) {
      toast.error('管理员会话已切换，请重新选择头像')
      return
    }
    const controller = new AbortController()
    avatarUploadRef.current = controller
    setAvatarUploading(true)
    try {
      const url = await publishAgentAvatar(pending.objectKey, pending.agentId, controller.signal)
      if (controller.signal.aborted) return
      setForm((prev) => ({
        ...prev,
        avatar: url,
        avatar_object_key: pending.objectKey,
        avatar_client_upload_id: pending.clientUploadId,
        avatar_admin_id: pending.adminId,
      }))
      setAvatarPendingConfirmation(null)
      toast.success('头像已确认并发布，保存后生效')
    } catch (err) {
      if (!controller.signal.aborted) toast.error(`头像发布失败: ${getErrorMessage(err)}`)
    } finally {
      if (avatarUploadRef.current === controller) {
        avatarUploadRef.current = null
        setAvatarUploading(false)
      }
    }
  }, [avatarPendingConfirmation, adminId])

  const handleAvatarDiscard = useCallback(() => {
    resetAvatarPreview()
  }, [resetAvatarPreview])

  const handleSubmit = useCallback(() => {
    if (avatarUploading) return
    if (avatarPendingConfirmation) {
      toast.error('请先确认或取消当前头像预览')
      return
    }
    if (form.avatar_client_upload_id && (!adminId || form.avatar_admin_id !== String(adminId))) {
      toast.error('管理员会话已切换，请重新选择头像')
      return
    }
    if (!form.provider.trim()) {
      toast.error('provider 不能为空')
      return
    }
    if (dialogMode === 'create' && !form.nickname.trim()) {
      toast.error('昵称不能为空')
      return
    }
    const input: AiAgentUpsertInput = {
      user_id: form.user_id,
      nickname: form.nickname.trim() || undefined,
      account: dialogMode === 'create' ? form.account.trim() || undefined : undefined,
      avatar: form.avatar || undefined,
      avatar_object_key: form.avatar_object_key,
      avatar_client_upload_id: form.avatar_client_upload_id,
      provider: form.provider.trim(),
      role_id: form.role_id.trim() || undefined,
      model: form.model.trim() || undefined,
      description: form.description,
      visibility: form.visibility,
      category: form.category.trim() || undefined,
      voice_id: form.voice_id.trim() || undefined,
      greeting: form.greeting,
      temperature: form.temperature,
    }
    upsertMutation.mutate(input)
  }, [form, dialogMode, upsertMutation, avatarUploading, avatarPendingConfirmation, adminId])

  const columns = useMemo<LegacyColumnDef<AiAgentListItem>[]>(
    () => [
      {
        header: '助手',
        accessorKey: 'nickname',
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.nickname || '(未命名)'}</span>
            <button
              type="button"
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                void navigator.clipboard?.writeText(row.original.user_id)
                toast.success('UID 已复制')
              }}
            >
              <Copy className="h-3 w-3" />
              {row.original.user_id}
            </button>
          </div>
        ),
      },
      {
        header: '模型',
        cell: ({ row }) => (
          <span className="text-sm">
            {row.original.provider}
            {row.original.model ? ` / ${row.original.model}` : ''}
          </span>
        ),
      },
      {
        header: '角色',
        cell: ({ row }) => (
          <div className="flex flex-col text-sm">
            <span>{row.original.role_name || row.original.role_id || '未绑定'}</span>
            {row.original.role_version ? (
              <span className="text-xs text-muted-foreground">
                已发布 v{row.original.role_version}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        header: '可见性',
        cell: ({ row }) =>
          row.original.visibility === 1 ? (
            <Badge variant="default">公开</Badge>
          ) : (
            <Badge variant="secondary">私有</Badge>
          ),
      },
      {
        header: '状态',
        cell: ({ row }) =>
          row.original.status === 1 ? (
            <Badge variant="default">启用</Badge>
          ) : (
            <Badge variant="destructive">停用</Badge>
          ),
      },
      {
        header: '操作',
        cell: ({ row }) => (
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => void openEdit(row.original)}>
              <Pencil className="mr-1 h-3.5 w-3.5" />
              编辑
            </Button>
            {canMandate ? (
              <Button variant="ghost" size="sm" onClick={() => openMandate(row.original)}>
                <Wallet className="mr-1 h-3.5 w-3.5" />
                支付授权
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => setStatusConfirm(row.original)}>
              <Power className="mr-1 h-3.5 w-3.5" />
              {row.original.status === 1 ? '停用' : '启用'}
            </Button>
          </div>
        ),
      },
    ],
    [openEdit, openMandate, canMandate]
  )

  const table = useLegacyTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  // 首选服务端 URL（公网/公开桶时直读可用）；403 失败后回退本地 blob，再退占位符
  const avatarImgSrc = avatarPendingConfirmation && avatarFallbackUrl
    ? avatarFallbackUrl
    : avatarLoadFailed && avatarFallbackUrl ? avatarFallbackUrl : form.avatar
  const avatarUnavailable = avatarLoadFailed && !avatarFallbackUrl

  if (isLoading) return <LoadingState message="加载 AI 助手列表..." />
  if (error) return <ErrorState message="加载 AI 助手列表失败" onRetry={() => refetch()} />

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI 助手管理"
        description="管理透明 AI 助手（account_type=1）。公开助手进入客户端助手广场；停用后不再回复也不可发现。"
      />

      <FilterBar
        onReset={categoryInput ? () => {
          setCategoryInput('')
          setParams({ page: 1, category: '' })
        } : undefined}
        extraActions={
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            新建助手
          </Button>
        }
      >
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">分类</span>
          <Input
            data-testid="category-filter"
            className="h-9 rounded-md border bg-background px-3 text-sm"
            value={categoryInput}
            placeholder="输入分类筛选"
            onChange={(e) => setCategoryInput(e.target.value)}
          />
        </label>
      </FilterBar>

      <DataTable table={table} />
      <DataTablePagination
        page={params.page}
        pageSize={params.size}
        total={data?.total ?? 0}
        onPageChange={(page) => setParams({ page })}
        onPageSizeChange={(size) => setParams({ page: 1, size })}
        dataUpdatedAt={dataUpdatedAt}
        onRefresh={() => refetch()}
      />

      {/* 新建/编辑对话框 */}
      <Dialog open={dialogOpen} onOpenChange={(open) => {
        if (!open) {
          avatarUploadRef.current?.abort()
          resetAvatarPreview()
        }
        setDialogOpen(open)
      }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dialogMode === 'create' ? '新建 AI 助手' : '编辑 AI 助手'}</DialogTitle>
            <DialogDescription>
              角色模板统一维护提示词、能力和知识库策略；此处只管理助手身份与运行参数。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {dialogMode === 'create' && (
              <div className="space-y-2">
                <Label htmlFor="f_account">账号（account，可留空自动生成）</Label>
                <Input
                  id="f_account"
                  value={form.account}
                  onChange={(e) => setForm({ ...form, account: e.target.value })}
                  placeholder="如 ai_chat_pal"
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="f_nickname">昵称</Label>
                <Input
                  id="f_nickname"
                  value={form.nickname}
                  onChange={(e) => setForm({ ...form, nickname: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="f_provider">Provider</Label>
                <Input
                  id="f_provider"
                  value={form.provider}
                  onChange={(e) => setForm({ ...form, provider: e.target.value })}
                  placeholder="qianfan / openai"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="f_role_id">角色模板（行为配置继承自已发布角色）</Label>
              <select
                id="f_role_id"
                data-testid="f-role-id"
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                value={form.role_id}
                onChange={(e) => setForm({ ...form, role_id: e.target.value })}
              >
                <option value="">未绑定（仅兼容历史助手）</option>
                {form.role_id &&
                !roleOptions.some((role) => role.code === form.role_id) ? (
                  <option value={form.role_id}>当前角色：{form.role_id}（已停用或不可用）</option>
                ) : null}
                {roleOptions.map((role) => (
                  <option key={role.code} value={role.code}>
                    {role.name}（{role.code}，v{role.active_version || '草稿'}）
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                绑定角色后，提示词、知识库和群/主动能力以角色发布版本为准。
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="f_model">模型（可选，留空用 provider 默认）</Label>
              <Input
                id="f_model"
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
                placeholder="如 deepseek-chat"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="f_desc">简介（description，助手广场展示）</Label>
              <Input
                id="f_desc"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="flex items-center gap-4 rounded-lg border p-4">
              {avatarImgSrc && !avatarUnavailable ? (
                <img
                  data-testid="avatar-preview"
                  src={avatarImgSrc}
                  alt="头像"
                  className="h-14 w-14 rounded-full border object-cover"
                  onError={() => setAvatarLoadFailed(true)}
                />
              ) : (
                <div
                  data-testid={avatarImgSrc ? 'avatar-preview-fallback' : undefined}
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-muted px-1 text-center text-xs text-muted-foreground"
                >
                  {form.avatar ? '不可预览' : '无头像'}
                </div>
              )}
              <div className="space-y-1">
                <span className="font-medium">头像</span>
                <p className="text-xs text-muted-foreground">
                  上传后先获取服务端预览；确认发布后，再随用户资料展示
                </p>
                {avatarUnavailable && form.avatar ? (
                  <p
                    data-testid="avatar-url-fallback"
                    className="max-w-[260px] truncate font-mono text-xs text-muted-foreground"
                    title={form.avatar}
                  >
                    {form.avatar}
                  </p>
                ) : null}
                {avatarPendingConfirmation ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      data-testid="avatar-confirm"
                      disabled={avatarUploading}
                      onClick={() => void handleAvatarConfirm()}
                    >
                      {avatarUploading ? '发布中...' : '确认使用并发布'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={avatarUploading}
                      onClick={handleAvatarDiscard}
                    >
                      取消预览
                    </Button>
                  </div>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={avatarUploading}
                  onClick={() => avatarInputRef.current?.click()}
                >
                  <Upload className="mr-1 h-3.5 w-3.5" />
                  {avatarUploading ? '处理中...' : '上传头像'}
                </Button>
                <input
                  ref={avatarInputRef}
                  data-testid="avatar-input"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    void handleAvatarChange(file)
                    e.target.value = ''
                  }}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="f_category">分类（category，助手广场分组展示）</Label>
                <Input
                  id="f_category"
                  data-testid="f-category"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  placeholder="如 medical / legal"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="f_voice">语音音色（voice_id）</Label>
                <Input
                  id="f_voice"
                  data-testid="f-voice"
                  value={form.voice_id}
                  onChange={(e) => setForm({ ...form, voice_id: e.target.value })}
                  placeholder="如 xiaoyan / zh-CN-XiaoxiaoNeural"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="f_greeting">欢迎语（greeting，会话开场白）</Label>
              <Input
                id="f_greeting"
                data-testid="f-greeting"
                value={form.greeting}
                onChange={(e) => setForm({ ...form, greeting: e.target.value })}
                placeholder="您好，我是您的专属助手……"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="f_temperature">温度（temperature，0-1）</Label>
                <Input
                  id="f_temperature"
                  data-testid="f-temperature"
                  type="number"
                  min={0}
                  max={1}
                  step={0.1}
                  value={String(form.temperature)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      temperature: Number.parseFloat(e.target.value) || 0,
                    })
                  }
                />
              </div>
            </div>
            <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              提示词和能力由角色模板统一维护。助手页只负责身份、模型、可见性与角色绑定；
              未绑定角色的历史助手继续由后端兼容字段运行，但新页面不会再覆盖这些字段。
            </div>
            <div className="flex items-center justify-between rounded-lg border p-4">
              <div className="space-y-0.5">
                <span className="font-medium">公开可发现</span>
                <p className="text-sm text-muted-foreground">开启后进入客户端助手广场</p>
              </div>
              <Switch
                checked={form.visibility === 1}
                onCheckedChange={(v) => setForm({ ...form, visibility: v ? 1 : 0 })}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => { avatarUploadRef.current?.abort(); setDialogOpen(false) }}>
              取消
            </Button>
            <Button onClick={handleSubmit} disabled={upsertMutation.isPending || avatarUploading || Boolean(avatarPendingConfirmation)}>
              {upsertMutation.isPending ? '保存中...' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 受控支付授权（admin 应急入口） */}
      <Dialog open={Boolean(mandateAgent)} onOpenChange={(open) => !open && setMandateAgent(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>支付授权 — {mandateAgent?.nickname}</DialogTitle>
            <DialogDescription>
              为该 Agent 创建受控支付额度（付款人为 Agent 属主）。同一 Agent 仅保留一个有效授权，新授权将替换旧授权。
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="mandate-max-amount" className="text-right">
                单笔上限（元）
              </Label>
              <Input
                id="mandate-max-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={mandateForm.maxAmount}
                onChange={(e) => setMandateForm((p) => ({ ...p, maxAmount: e.target.value }))}
                className="col-span-3"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="mandate-max-total" className="text-right">
                周期累计上限（元）
              </Label>
              <Input
                id="mandate-max-total"
                type="number"
                min="0.01"
                step="0.01"
                value={mandateForm.maxTotal}
                onChange={(e) => setMandateForm((p) => ({ ...p, maxTotal: e.target.value }))}
                className="col-span-3"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="mandate-expires" className="text-right">
                有效期（天）
              </Label>
              <Input
                id="mandate-expires"
                type="number"
                min="1"
                step="1"
                value={mandateForm.expiresInDays}
                onChange={(e) => setMandateForm((p) => ({ ...p, expiresInDays: e.target.value }))}
                className="col-span-3"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMandateAgent(null)}>
              取消
            </Button>
            <Button onClick={handleMandateSubmit} disabled={mandateMutation.isPending}>
              {mandateMutation.isPending ? '提交中...' : '创建授权'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 启停确认 */}
      <ConfirmDialog
        open={Boolean(statusConfirm)}
        onOpenChange={(open) => !open && setStatusConfirm(null)}
        title={statusConfirm?.status === 1 ? '停用 AI 助手' : '启用 AI 助手'}
        description={
          statusConfirm?.status === 1
            ? `停用「${statusConfirm?.nickname}」后将不再回复消息，也不会出现在助手广场。`
            : `启用「${statusConfirm?.nickname}」后将恢复回复并可被发现。`
        }
        loading={statusMutation.isPending}
        onConfirm={() => {
          if (statusConfirm) {
            statusMutation.mutate({
              userId: statusConfirm.user_id,
              status: statusConfirm.status === 1 ? 0 : 1,
            })
          }
        }}
      />
    </div>
  )
}
