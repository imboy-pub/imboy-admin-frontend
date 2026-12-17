import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, Link2, PowerOff, Power, ShieldX, UserCheck } from 'lucide-react'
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ConfirmDialog, EmptyState, ErrorState, LoadingState } from '@/components/shared'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { getErrorMessage } from '@/lib/errorUtils'
import { t } from '@/i18n'
import { SystemAnnouncementTargetsEditor } from './SystemAnnouncementTargetsEditor'
import { WRITE_PERMISSION, validateExternalOrganizationId } from '../api/contracts'
import {
  bindingExpiryLabel,
  bindingExpiryState,
  bindingStateLabel,
  classifyIntegrationFailure,
  integrationFailureMessage,
  integrationWiredOption,
  type ApiErrorLike,
  type BindingView,
} from '../api/pureFunctions'
import {
  confirmBinding,
  createBinding,
  listBindings,
  newIdempotencyKey,
  setBindingEnabled,
  setBindingExpires,
  unbindBinding,
} from '../api/public'

function toApiError(err: unknown): ApiErrorLike | null {
  return err && typeof err === 'object' ? (err as ApiErrorLike) : null
}

function canConfigureAnnouncement(row: BindingView, now: number): boolean {
  // The live binding gate allows a pinned, enabled binding without Owner confirmation.
  return row.organizationId !== null && row.enabled === true &&
    (row.bindingState === 'confirmed' || row.bindingState === 'pending') &&
    (row.authorizationExpiresAt === null || Date.parse(row.authorizationExpiresAt) > now)
}

type PendingAction =
  | { kind: 'confirm'; binding: BindingView }
  | { kind: 'reject'; binding: BindingView }
  | { kind: 'enable'; binding: BindingView }
  | { kind: 'disable'; binding: BindingView }
  | { kind: 'expires'; binding: BindingView }

type SystemBindingPanelProps = {
  systemId: string
  systemArchived?: boolean
}

/**
 * 企业来源绑定治理面板（AD03；GI-09..GI-13 + GI-14 delta 候选）。
 *
 * - 状态机展示：pending / confirmed / disabled / revoked（v0.9 §A.1）；
 * - 发起绑定入口（external_organization_id）：GI-14★ delta 候选端点，
 *   BE 未实现时诚实失败（aggregationUnavailable），不伪造数据；
 * - Owner 确认（GI-10）：adm 会话下输入目标 org TSID + 可信 Owner user TSID；
 *   「拒绝」= GI-13 软解绑（pending 行置 revoked）；
 * - 启停（GI-11）/ 有效期（GI-12）：全部 expected_version CAS。
 */
export function SystemBindingPanel({ systemId, systemArchived = false }: SystemBindingPanelProps) {
  const queryClient = useQueryClient()
  const { allowed: canWrite } = useAdminPermission({ permission: WRITE_PERMISSION })
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [announcementScope, setAnnouncementScope] = useState<{
    systemId: string; externalId: string; organizationId: string
  } | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState({ externalOrganizationId: '' })
  const [actionError, setActionError] = useState<string | null>(null)
  // GI-10 确认弹层输入（org TSID + Owner user TSID）；GI-12 有效期弹层输入
  const [confirmForm, setConfirmForm] = useState({ organizationId: '', ownerUserId: '' })
  const [expiresForm, setExpiresForm] = useState({ authorizationExpiresAt: '', cancelExpiry: false })

  const queryKey = useMemo(() => ['enterprise_integration', 'bindings', systemId], [systemId])
  const query = useQuery({
    queryKey,
    queryFn: () => listBindings({ systemId }),
    enabled: systemId.length > 0,
  })

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey })
    void queryClient.invalidateQueries({ queryKey: ['enterprise_integration', 'system', systemId] })
    void queryClient.invalidateQueries({ queryKey: ['enterprise_integration', 'systems'] })
  }, [queryClient, queryKey, systemId])

  const mutation = useMutation({
    mutationFn: async (action: PendingAction) => {
      const options = { permissions: canWrite ? [WRITE_PERMISSION] : [], idempotencyKey: newIdempotencyKey() }
      const row = action.binding
      const scope = { systemId, externalOrganizationId: row.externalOrganizationId }
      if (action.kind === 'confirm') {
        await confirmBinding(scope.systemId, scope.externalOrganizationId, {
          organizationId: confirmForm.organizationId,
          ownerUserId: confirmForm.ownerUserId,
          expectedVersion: row.configurationVersion,
        }, options)
        return
      }
      if (action.kind === 'reject') {
        await unbindBinding(scope.systemId, scope.externalOrganizationId, row, options)
        return
      }
      if (action.kind === 'enable' || action.kind === 'disable') {
        await setBindingEnabled(scope.systemId, scope.externalOrganizationId, row, {
          enabled: action.kind === 'enable',
          expectedVersion: row.configurationVersion,
        }, options)
        return
      }
      await setBindingExpires(scope.systemId, scope.externalOrganizationId, row, {
        authorizationExpiresAt: expiresForm.cancelExpiry ? null : expiresForm.authorizationExpiresAt.trim(),
        expectedVersion: row.configurationVersion,
      }, options)
    },
    onSuccess: () => {
      setActionError(null)
      setConfirmForm({ organizationId: '', ownerUserId: '' })
      setExpiresForm({ authorizationExpiresAt: '', cancelExpiry: false })
      refresh()
    },
    onError: (err: unknown) => {
      const kind = classifyIntegrationFailure(toApiError(err), integrationWiredOption())
      setActionError(`${integrationFailureMessage(kind)}（${getErrorMessage(err)}）`)
    },
    onSettled: () => setPending(null),
  })

  const createMutation = useMutation({
    mutationFn: async () => {
      const options = { permissions: canWrite ? [WRITE_PERMISSION] : [], idempotencyKey: newIdempotencyKey() }
      await createBinding({ systemId, externalOrganizationId: createForm.externalOrganizationId }, options)
    },
    onSuccess: () => {
      setActionError(null)
      setCreateOpen(false)
      setCreateForm({ externalOrganizationId: '' })
      refresh()
    },
    onError: (err: unknown) => {
      const kind = classifyIntegrationFailure(toApiError(err), integrationWiredOption())
      setActionError(`${integrationFailureMessage(kind)}（${getErrorMessage(err)}）`)
    },
  })

  const submitCreate = () => {
    const invalid = validateExternalOrganizationId(createForm.externalOrganizationId)
    if (invalid !== null) {
      setActionError(invalid)
      return
    }
    createMutation.mutate()
  }

  const rows = useMemo(() => query.data?.items ?? [], [query.data])
  const failureKind = query.error
    ? classifyIntegrationFailure(toApiError(query.error), integrationWiredOption())
    : null
  const writeDisabled = !canWrite
  // 到期判定基准（react-hooks/purity 同款豁免位；fallback=最近一次成功 refetch）
  const [mountNowMs] = useState(() => Date.now())
  const nowMs = query.dataUpdatedAt > 0 ? query.dataUpdatedAt : mountNowMs
  const announcementBinding = rows.find((row) =>
    announcementScope?.systemId === systemId &&
    announcementScope.externalId === row.externalOrganizationId &&
    announcementScope.organizationId === row.organizationId &&
    canConfigureAnnouncement(row, nowMs),
  )

  const pendingConfirm = pending?.kind === 'confirm' ? pending.binding : null
  const pendingExpires = pending?.kind === 'expires' ? pending.binding : null

  let body
  if (query.isLoading) {
    body = <LoadingState message={t('ent.integration.bindingsLoading')} />
  } else if (failureKind !== null) {
    body = (
      <ErrorState
        message={t('ent.integration.bindingsLoadError', { message: integrationFailureMessage(failureKind) })}
        onRetry={() => void query.refetch()}
      />
    )
  } else if (rows.length === 0) {
    body = <EmptyState title={t('ent.integration.bindingsEmpty')} description={t('ent.integration.bindingsEmptyHint')} />
  } else {
    body = (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('ent.integration.colExternalOrg')}</TableHead>
            <TableHead>{t('ent.integration.colOrg')}</TableHead>
            <TableHead>{t('ent.integration.colBindingState')}</TableHead>
            <TableHead>{t('ent.integration.colAuthExpiry')}</TableHead>
            <TableHead>{t('ent.integration.colConfirmedAt')}</TableHead>
            <TableHead className="text-right">{t('ent.integration.colActions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const expiry = bindingExpiryState(row, nowMs)
            return (
              <TableRow key={`${row.systemId}:${row.externalOrganizationId}`} data-binding-ext-org={row.externalOrganizationId}>
                <TableCell className="font-mono text-xs">{row.externalOrganizationId}</TableCell>
                <TableCell className="text-xs">
                  {row.orgDisplayName || row.organizationId || '—'}
                </TableCell>
                <TableCell>
                  <Badge
                    variant={row.bindingState === 'confirmed' ? 'secondary' : row.bindingState === 'unknown' ? 'destructive' : 'outline'}
                    data-testid={`integration-binding-state-${row.externalOrganizationId}`}
                  >
                    {bindingStateLabel(row.bindingState)}
                  </Badge>
                  {row.enabled === true && (
                    <Badge variant="secondary" className="ml-1">{t('ent.integration.enabledBadge')}</Badge>
                  )}
                </TableCell>
                <TableCell className="text-xs">
                  <span className="font-mono">{row.authorizationExpiresAt || '—'}</span>
                  <span className="ml-1 text-muted-foreground">{bindingExpiryLabel(expiry)}</span>
                </TableCell>
                <TableCell className="font-mono text-xs">{row.confirmedAt || '—'}</TableCell>
                <TableCell className="space-x-1 text-right">
                  {row.organizationId !== null && canConfigureAnnouncement(row, nowMs) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const organizationId = row.organizationId
                        if (organizationId === null) return
                        setAnnouncementScope({ systemId, externalId: row.externalOrganizationId, organizationId })
                      }}
                    >
                      {t('ent.integration.announcementTargets.legend')}
                    </Button>
                  )}
                  {row.bindingState === 'pending' && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={writeDisabled}
                        onClick={() => setPending({ kind: 'confirm', binding: row })}
                        data-testid={`integration-binding-confirm-${row.externalOrganizationId}`}
                      >
                        <UserCheck className="mr-1 h-3.5 w-3.5" />
                        {t('ent.integration.confirmBindingButton')}
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={writeDisabled}
                        onClick={() => setPending({ kind: 'reject', binding: row })}
                        data-testid={`integration-binding-reject-${row.externalOrganizationId}`}
                      >
                        <ShieldX className="mr-1 h-3.5 w-3.5" />
                        {t('ent.integration.rejectBindingButton')}
                      </Button>
                    </>
                  )}
                  {row.bindingState !== 'pending' && (
                    <>
                      {row.enabled === false && row.bindingState === 'disabled' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={writeDisabled || expiry === 'expired'}
                          onClick={() => setPending({ kind: 'enable', binding: row })}
                          data-testid={`integration-binding-enable-${row.externalOrganizationId}`}
                        >
                          <Power className="mr-1 h-3.5 w-3.5" />
                          {t('ent.integration.enableBindingButton')}
                        </Button>
                      )}
                      {(row.bindingState === 'confirmed') && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={writeDisabled}
                          onClick={() => setPending({ kind: 'disable', binding: row })}
                          data-testid={`integration-binding-disable-${row.externalOrganizationId}`}
                        >
                          <PowerOff className="mr-1 h-3.5 w-3.5" />
                          {t('ent.integration.disableBindingButton')}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={writeDisabled}
                        onClick={() => setPending({ kind: 'expires', binding: row })}
                        data-testid={`integration-binding-expires-${row.externalOrganizationId}`}
                      >
                        <CalendarClock className="mr-1 h-3.5 w-3.5" />
                        {t('ent.integration.expiresBindingButton')}
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={writeDisabled}
                        onClick={() => setPending({ kind: 'reject', binding: row })}
                        data-testid={`integration-binding-unbind-${row.externalOrganizationId}`}
                      >
                        {t('ent.integration.unbindBindingButton')}
                      </Button>
                    </>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    )
  }

  return (
    <Card data-testid="integration-binding-panel">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">{t('ent.integration.bindingsPanelTitle')}</CardTitle>
        <Button
          size="sm"
          disabled={writeDisabled || systemId.length === 0}
          onClick={() => setCreateOpen(true)}
          data-testid="integration-binding-create"
        >
          <Link2 className="mr-1 h-4 w-4" />
          {t('ent.integration.createBindingButton')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!canWrite && (
          <p className="text-xs text-muted-foreground" data-testid="integration-binding-readonly-hint">
            {t('ent.integration.readonlyHint', { permission: WRITE_PERMISSION })}
          </p>
        )}
        <p className="text-xs text-muted-foreground" data-testid="integration-binding-scope-hint">
          {t('ent.integration.bindingScopeHint')}
        </p>
        {actionError !== null && (
          <p className="text-xs text-destructive" role="alert" data-testid="integration-binding-action-error">
            {actionError}
          </p>
        )}
        {body}
      </CardContent>

      <Dialog open={announcementBinding !== undefined} onOpenChange={(open) => {
        if (!open) setAnnouncementScope(null)
      }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('ent.integration.announcementTargets.dialogTitle')}</DialogTitle>
            <DialogDescription>
              {announcementBinding?.orgDisplayName || announcementBinding?.organizationId}
            </DialogDescription>
          </DialogHeader>
          {announcementBinding?.organizationId && (
            <SystemAnnouncementTargetsEditor
              key={`${systemId}:${announcementBinding.organizationId}`}
              systemId={systemId}
              organizationId={announcementBinding.organizationId}
              organizationLabel={announcementBinding.orgDisplayName || t('ent.integration.announcementTargets.organizationFallback')}
              canWrite={canWrite && !systemArchived}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* 发起绑定（GI-14★ delta 候选；后端未实现 → 诚实失败） */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('ent.integration.createBindingTitle')}</DialogTitle>
            <DialogDescription>{t('ent.integration.createBindingDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ei-binding-ext-org">{t('ent.integration.externalOrgLabel')}</Label>
            <Input
              id="ei-binding-ext-org"
              value={createForm.externalOrganizationId}
              onChange={(event) => setCreateForm({ externalOrganizationId: event.target.value })}
              placeholder={t('ent.integration.externalOrgPlaceholder')}
              className="font-mono"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              {t('ent.integration.cancel')}
            </Button>
            <Button
              onClick={submitCreate}
              disabled={createMutation.isPending}
              data-testid="integration-binding-create-submit"
            >
              {createMutation.isPending ? t('ent.integration.submitting') : t('ent.integration.submitBinding')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* GI-10 Owner 确认（org TSID + Owner user TSID；CAS） */}
      <Dialog
        open={pendingConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('ent.integration.confirmBindingTitle')}</DialogTitle>
            <DialogDescription>{t('ent.integration.confirmBindingDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ei-confirm-org">{t('ent.integration.confirmOrgLabel')}</Label>
            <Input
              id="ei-confirm-org"
              value={confirmForm.organizationId}
              inputMode="numeric"
              onChange={(event) => setConfirmForm({ ...confirmForm, organizationId: event.target.value })}
              placeholder={t('ent.integration.tsidPlaceholder')}
              className="font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ei-confirm-owner">{t('ent.integration.confirmOwnerLabel')}</Label>
            <Input
              id="ei-confirm-owner"
              value={confirmForm.ownerUserId}
              inputMode="numeric"
              onChange={(event) => setConfirmForm({ ...confirmForm, ownerUserId: event.target.value })}
              placeholder={t('ent.integration.tsidPlaceholder')}
              className="font-mono"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              {t('ent.integration.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (pending !== null) mutation.mutate(pending)
              }}
              disabled={mutation.isPending}
              data-testid="integration-binding-confirm-submit"
            >
              {mutation.isPending ? t('ent.integration.submitting') : t('ent.integration.confirmExecute')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* GI-12 授权有效期（RFC3339 或取消期限；CAS） */}
      <Dialog
        open={pendingExpires !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('ent.integration.expiresBindingTitle')}</DialogTitle>
            <DialogDescription>{t('ent.integration.expiresBindingDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ei-binding-expires">{t('ent.integration.expiresInputLabel')}</Label>
            <Input
              id="ei-binding-expires"
              value={expiresForm.authorizationExpiresAt}
              disabled={expiresForm.cancelExpiry}
              onChange={(event) => setExpiresForm({ ...expiresForm, authorizationExpiresAt: event.target.value })}
              placeholder="2027-12-31T00:00:00Z"
              className="font-mono"
            />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={expiresForm.cancelExpiry}
                onChange={(event) => setExpiresForm({ ...expiresForm, cancelExpiry: event.target.checked })}
                data-testid="integration-binding-expires-cancel"
              />
              {t('ent.integration.expiresCancelLabel')}
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              {t('ent.integration.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (pending !== null) mutation.mutate(pending)
              }}
              disabled={mutation.isPending}
              data-testid="integration-binding-expires-submit"
            >
              {mutation.isPending ? t('ent.integration.submitting') : t('ent.integration.confirmExecute')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* GI-13 解绑 / pending 拒绝（destructive 二次确认） */}
      <ConfirmDialog
        open={pending?.kind === 'reject' || pending?.kind === 'enable' || pending?.kind === 'disable'}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
        title={
          pending?.kind === 'reject'
            ? t('ent.integration.rejectBindingTitle')
            : pending?.kind === 'disable'
              ? t('ent.integration.disableBindingTitle')
              : t('ent.integration.enableBindingTitle')
        }
        description={
          pending === null
            ? ''
            : pending.kind === 'reject'
              ? t('ent.integration.rejectBindingDescription', { extOrg: pending.binding.externalOrganizationId })
              : pending.kind === 'disable'
                ? t('ent.integration.disableBindingDescription', { extOrg: pending.binding.externalOrganizationId })
                : t('ent.integration.enableBindingDescription', { extOrg: pending.binding.externalOrganizationId })
        }
        confirmText={t('ent.integration.confirmExecute')}
        variant={pending?.kind === 'reject' ? 'destructive' : 'default'}
        loading={mutation.isPending}
        onConfirm={() => {
          if (pending !== null) mutation.mutate(pending)
        }}
      />
    </Card>
  )
}
