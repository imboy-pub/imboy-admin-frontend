import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLegacyTable, getCoreRowModel, type LegacyColumnDef } from '@tanstack/react-table/legacy'
import { Building2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { DataTable, DataTablePagination, EmptyState, ErrorState, PageHeader } from '@/components/shared'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { useListQueryState } from '@/hooks/useListQueryState'
import { t } from '@/i18n'
import {
  INTEGRATION_BACKEND_WIRED,
  READ_PERMISSION,
  SYSTEM_STATUSES,
  SYSTEM_STATUS_LABELS,
  WRITE_PERMISSION,
} from '../api/contracts'
import {
  classifyIntegrationFailure,
  integrationFailureMessage,
  integrationWiredOption,
  systemStatusLabel,
  validateSystemDisplayName,
  validateSystemName,
  type ApiErrorLike,
  type SystemSummary,
} from '../api/pureFunctions'
import { createSystem, listSystems, newIdempotencyKey } from '../api/public'
import { OwnerClaimPanel } from '../components/OwnerClaimPanel'

type ListState = {
  status: string
  q: string
  page: number
  size: number
}

function toApiError(err: unknown): ApiErrorLike | null {
  return err && typeof err === 'object' ? (err as ApiErrorLike) : null
}

/**
 * Admin 第三方系统集成接入 — 系统列表（`/enterprise/integration-systems`）。
 *
 * 系统是**平台级实体**（合同 §A：org 归属在绑定层），GI-01 无 organization_id
 * 参数——与 Application 治理面「显式 org」约定不同，这里不需要 org 输入。
 * BE01 未接线（404/501）时展示诚实失败提示，不伪造数据。
 */
export function IntegrationSystemsPage() {
  const navigate = useNavigate()
  const { state, setState } = useListQueryState<ListState>({
    status: '',
    q: '',
    page: 1,
    size: 10,
  })

  const { allowed: canRead, loading: permLoading } = useAdminPermission({ permission: READ_PERMISSION })
  const { allowed: canWrite } = useAdminPermission({ permission: WRITE_PERMISSION })
  const readReady = canRead && !permLoading

  const query = useQuery({
    queryKey: ['enterprise_integration', 'systems', state.status, state.q, state.page, state.size],
    queryFn: () =>
      listSystems({
        page: state.page,
        size: state.size,
        status: state.status.length > 0 ? state.status : undefined,
        q: state.q.trim().length > 0 ? state.q.trim() : undefined,
      }),
    enabled: readReady,
  })

  const updateScope = useCallback(
    (patch: Partial<ListState>) => {
      // 分页/筛选变化时重置 page=1（仓内规范）
      setState({ ...patch, page: patch.page ?? 1 })
    },
    [setState]
  )

  const openDetail = useCallback(
    (row: SystemSummary) => {
      navigate(`/enterprise/integration-systems/${encodeURIComponent(row.id)}`)
    },
    [navigate]
  )

  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState({ name: '', displayName: '', expiresAt: '' })
  const [createError, setCreateError] = useState<string | null>(null)

  const createMutation = useMutation({
    mutationFn: async () =>
      createSystem(
        {
          name: createForm.name,
          displayName: createForm.displayName,
          expiresAt: createForm.expiresAt.trim().length > 0 ? createForm.expiresAt.trim() : null,
        },
        { permissions: canWrite ? [WRITE_PERMISSION] : [], idempotencyKey: newIdempotencyKey() }
      ),
    onSuccess: (issued) => {
      setCreateError(null)
      setCreateOpen(false)
      setCreateForm({ name: '', displayName: '', expiresAt: '' })
      void queryClient.invalidateQueries({ queryKey: ['enterprise_integration', 'systems'] })
      // 直接跳到详情页完成首把密钥的一次性查看（窗口在内存仓，路由跳转不清空）
      navigate(
        `/enterprise/integration-systems/${encodeURIComponent(issued.key.id)}?reveal=${encodeURIComponent(issued.key.id)}`
      )
    },
    onError: (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err)
      const apiError = toApiError(err)
      setCreateError(
        apiError !== null
          ? `${integrationFailureMessage(classifyIntegrationFailure(apiError, integrationWiredOption()))}（${message}）`
          : message
      )
    },
  })

  const submitCreate = () => {
    const nameError = validateSystemName(createForm.name)
    if (nameError !== null) {
      setCreateError(nameError)
      return
    }
    const displayNameError = validateSystemDisplayName(createForm.displayName)
    if (displayNameError !== null) {
      setCreateError(displayNameError)
      return
    }
    const expiresAt = createForm.expiresAt.trim()
    if (expiresAt.length > 0 && Number.isNaN(Date.parse(expiresAt))) {
      setCreateError(t('ent.integration.invalidExpiresAt'))
      return
    }
    createMutation.mutate()
  }

  const columns = useMemo<LegacyColumnDef<SystemSummary>[]>(
    () => [
      { header: t('ent.integration.colSystemId'), cell: ({ row }) => <span className="font-mono text-xs">{row.original.id}</span> },
      { header: t('ent.integration.colName'), cell: ({ row }) => <span className="font-mono text-xs">{row.original.name || '-'}</span> },
      { header: t('ent.integration.colDisplayName'), cell: ({ row }) => row.original.displayName || '-' },
      {
        header: t('ent.integration.colStatus'),
        cell: ({ row }) => (
          <Badge
            variant={
              row.original.status === 'active'
                ? 'secondary'
                : row.original.status === 'unknown'
                  ? 'destructive'
                  : 'outline'
            }
            data-testid={`integration-system-status-${row.original.id}`}
          >
            {systemStatusLabel(row.original.status)}
          </Badge>
        ),
      },
      { header: t('ent.integration.colKeys'), cell: ({ row }) => row.original.keyCount },
      { header: t('ent.integration.colBindings'), cell: ({ row }) => row.original.bindingCount },
      { header: t('ent.integration.colUpdatedAt'), cell: ({ row }) => <span className="font-mono text-xs">{row.original.updatedAt || '-'}</span> },
      {
        header: t('ent.integration.colActions'),
        cell: ({ row }) => (
          <Button variant="ghost" size="sm" onClick={() => openDetail(row.original)}>
            {t('ent.integration.detailAction')}
          </Button>
        ),
      },
    ],
    [openDetail]
  )

  const rows = useMemo(() => query.data?.items ?? [], [query.data])
  const table = useLegacyTable({ data: rows, columns, getCoreRowModel: getCoreRowModel() })

  const failureKind = query.error
    ? classifyIntegrationFailure(toApiError(query.error), integrationWiredOption())
    : null

  let body
  if (!readReady) {
    body = (
      <EmptyState
        icon={<Building2 className="h-8 w-8" />}
        title={t('ent.integration.readPermTitle')}
        description={t('ent.integration.readPermDescription')}
      />
    )
  } else if (failureKind !== null) {
    body = (
      <ErrorState
        message={t('ent.integration.listLoadError', { message: integrationFailureMessage(failureKind) })}
        onRetry={() => void query.refetch()}
      />
    )
  } else {
    body = (
      <div className="space-y-3">
        <DataTable
          table={table}
          loading={query.isLoading}
          emptyMessage={t('ent.integration.listEmpty')}
        />
        <DataTablePagination
          page={state.page}
          pageSize={state.size}
          total={query.data?.total ?? 0}
          onPageChange={(page) => setState({ page })}
          onPageSizeChange={(size) => updateScope({ size })}
          dataUpdatedAt={query.dataUpdatedAt}
          onRefresh={() => void query.refetch()}
        />
      </div>
    )
  }

  return (
    <div className="space-y-4" data-page="integration-systems">
      <PageHeader
        title={t('ent.integration.pageTitle')}
        description={t('ent.integration.pageDescription')}
      />
      {!permLoading && !canRead && (
        <p className="text-xs text-muted-foreground">
          {t('ent.integration.readonlyHint', { permission: READ_PERMISSION })}
        </p>
      )}
      {query.isError === false && !query.isLoading && failureKind === null && !INTEGRATION_BACKEND_WIRED && (
        <p className="text-xs text-amber-600 dark:text-amber-400" data-testid="integration-wired-hint">
          {t('ent.integration.wiredHint')}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('ent.integration.statusFilterLabel')}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ei-status">{t('ent.integration.statusFilterLabel')}</Label>
            <Select id="ei-status" value={state.status} onChange={(event) => updateScope({ status: event.target.value })}>
              <option value="">{t('ent.integration.filterAll')}</option>
              {SYSTEM_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {SYSTEM_STATUS_LABELS[status]}（{status}）
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ei-q">{t('ent.integration.qLabel')}</Label>
            <Input
              id="ei-q"
              value={state.q}
              onChange={(event) => updateScope({ q: event.target.value })}
              placeholder={t('ent.integration.qPlaceholder')}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">{t('ent.integration.listTitle')}</CardTitle>
          <Button
            size="sm"
            data-testid="create-integration-system"
            disabled={!canWrite}
            onClick={() => setCreateOpen(true)}
          >
            {t('ent.integration.createButton')}
          </Button>
        </CardHeader>
        <CardContent>{body}</CardContent>
      </Card>

      {/* AD09（策略 A，ADR-000-13 D-8）：待认领企业与 Owner 认领治理。
          GI-24/25/26 + GI-27/28★ 草案端点，BE17 未接线时诚实失败。 */}
      <OwnerClaimPanel />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('ent.integration.createTitle')}</DialogTitle>
            <DialogDescription>{t('ent.integration.createDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="ei-create-name">{t('ent.integration.nameLabel')}</Label>
              <Input
                id="ei-create-name"
                value={createForm.name}
                onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })}
                placeholder={t('ent.integration.namePlaceholder')}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ei-create-display">{t('ent.integration.displayNameLabel')}</Label>
              <Input
                id="ei-create-display"
                value={createForm.displayName}
                onChange={(event) => setCreateForm({ ...createForm, displayName: event.target.value })}
                placeholder={t('ent.integration.displayNamePlaceholder')}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ei-create-expires">{t('ent.integration.keyExpiresAtLabel')}</Label>
              <Input
                id="ei-create-expires"
                value={createForm.expiresAt}
                onChange={(event) => setCreateForm({ ...createForm, expiresAt: event.target.value })}
                placeholder="2027-12-31T00:00:00Z"
                className="font-mono"
              />
            </div>
            {createError !== null && (
              <p className="text-sm text-destructive" data-testid="integration-create-error">
                {createError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              {t('ent.integration.cancel')}
            </Button>
            <Button
              onClick={submitCreate}
              disabled={createMutation.isPending}
              data-testid="integration-create-submit"
            >
              {createMutation.isPending ? t('ent.integration.submitting') : t('ent.integration.submit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
