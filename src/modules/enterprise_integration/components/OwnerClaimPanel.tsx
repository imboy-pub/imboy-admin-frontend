import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DataTablePagination, ErrorState, LoadingState } from '@/components/shared'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { t } from '@/i18n'
import type { EntityId } from '@/types/common'
import { READ_PERMISSION, WRITE_PERMISSION, clampPageSize, DEFAULT_PAGE_SIZE } from '../api/contracts'
import {
  classifyIntegrationFailure,
  integrationAuditActionLabel,
  integrationFailureMessage,
} from '../api/pureFunctions'
import { OWNER_CLAIM_STATUSES, OWNER_CLAIM_BACKEND_WIRED, type DirectoryOwnerEvidence, type OwnerClaimStatus } from '../api/claimContracts'
import {
  claimEvidenceState,
  ownerClaimStatusLabel,
  type OwnerClaimAction,
  type OwnerClaimOrgView,
} from '../api/claimPureFunctions'
import {
  changeOrganizationOwner,
  claimOrganization,
  listOwnerClaimEvents,
  listOwnerClaimOrganizations,
  newIdempotencyKey,
  transferOrganizationOwner,
} from '../api/claimPublic'

type ClaimUiAction = {
  kind: OwnerClaimAction
  organizationId: EntityId
  evidence: DirectoryOwnerEvidence
}

type ConfirmedClaimAction = ClaimUiAction & { idempotencyKey: string }

/** 审计动作码（BE17 v0.9 草案字面量；INT01 终核）。 */
const AUDIT_ACTIONS_BY_KIND = {
  claim: 'organization_owner_claimed',
  change: 'organization_owner_changed',
  transfer: 'organization_owner_transferred',
} as const

function badgeVariant(status: OwnerClaimOrgView['ownerClaimStatus']): 'secondary' | 'destructive' | 'outline' {
  if (status === 'pending_claim') return 'secondary'
  if (status === 'unknown') return 'destructive'
  return 'outline'
}

function evidenceLabel(evidence: DirectoryOwnerEvidence | null): string {
  return evidence === null
    ? t('ent.integration.claim.evidenceMissing')
    : t('ent.integration.claim.evidenceReady', { system: evidence.sourceSystemId, external: evidence.externalUserId })
}

/**
 * 企业行操作区（**防抢占 UI 语义，强制**）：
 *  - 认领：仅 pending_claim 且证据就绪可点；无标记 → 禁用 + 可解释文案；
 *  - 变更/转移：仅 claimed 且证据就绪可点；入口即证据通道，**没有任何
 *    裸 owner_id 输入框**（请求体由 pureFunctions 唯一形状构造 + 熔断兜底）；
 *  - 后端未接线或无写权限时按钮禁用（诚实失败，不伪造可用性）。
 */
export function OwnerClaimOrgActions({ org, canWrite, wired, disabled, onAction }: {
  org: OwnerClaimOrgView
  canWrite: boolean
  wired: boolean
  disabled: boolean
    onAction: (_action: ClaimUiAction) => void
  }) {
  const evidence = claimEvidenceState(org)
  const evidenceBlocked = evidence !== 'ready'
  const blocked = !wired || !canWrite || disabled || evidenceBlocked
  const reason = evidenceBlocked
    ? (evidence === 'missingMarker'
        ? t('ent.integration.claim.evidenceMissingReason')
        : t('ent.integration.claim.evidenceUnknownReason'))
    : (!wired ? t('ent.integration.claim.unwired') : '')
  const actions: Array<{ kind: OwnerClaimAction; label: string; show: boolean }> = [
    { kind: 'claim', label: t('ent.integration.claim.claimAction'), show: org.ownerClaimStatus === 'pending_claim' },
    { kind: 'change', label: t('ent.integration.claim.changeAction'), show: org.ownerClaimStatus === 'claimed' },
    { kind: 'transfer', label: t('ent.integration.claim.transferAction'), show: org.ownerClaimStatus === 'claimed' },
  ]
  return (
    <div className="space-y-1" data-testid={`owner-claim-actions-${org.id}`}>
      <div className="flex flex-wrap gap-2">
        {actions.filter((action) => action.show).map((action) => (
          <Button
            key={action.kind}
            type="button"
            size="sm"
            variant={action.kind === 'transfer' ? 'destructive' : 'outline'}
            disabled={blocked}
            title={blocked && reason.length > 0 ? reason : undefined}
            onClick={() => {
              if (org.directoryOwnerMarker === null) return
              onAction({ kind: action.kind, organizationId: org.id, evidence: org.directoryOwnerMarker })
            }}
          >
            {action.label}
          </Button>
        ))}
      </div>
      {evidenceBlocked && reason.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid={`owner-claim-evidence-blocked-${org.id}`}>{reason}</p>
      )}
    </div>
  )
}

/** 审计事件展示位（GI-28★ 草案；未接线时诚实标注，不伪造记录）。 */
function OwnerClaimAuditSection({ rows }: { rows: OwnerClaimOrgView[] }) {
  const [orgId, setOrgId] = useState<EntityId>('')
  const events = useQuery({
    queryKey: ['enterprise_integration', 'owner-claim-events', orgId],
    queryFn: () => listOwnerClaimEvents(orgId),
    enabled: OWNER_CLAIM_BACKEND_WIRED && orgId.length > 0,
  })
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="owner-claim-audit-section">
      <h3 className="text-sm font-medium">{t('ent.integration.claim.auditTitle')}</h3>
      {!OWNER_CLAIM_BACKEND_WIRED ? (
        <p className="text-sm text-muted-foreground" role="status">{t('ent.integration.claim.auditUnwired')}</p>
      ) : (
        <>
          <label className="flex w-fit items-center gap-2 text-sm">
            {t('ent.integration.claim.chooseOrg')}
            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              value={orgId}
              onChange={(event) => setOrgId(event.currentTarget.value)}
            >
              <option value="">{t('ent.integration.claim.chooseOrgPlaceholder')}</option>
              {rows.map((row) => (
                <option key={row.id} value={row.id}>{row.displayName || row.name || row.id}</option>
              ))}
            </select>
          </label>
          {orgId.length === 0 ? null
            : events.isLoading ? <LoadingState message={t('ent.integration.claim.auditLoading')} />
              : events.isError ? <ErrorState message={t('ent.integration.claim.auditLoadError')} onRetry={() => void events.refetch()} />
                : (events.data?.length ?? 0) === 0 ? <p className="text-sm text-muted-foreground">{t('ent.integration.claim.auditEmpty')}</p>
                  : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('ent.integration.claim.colAction')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colOperator')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colOccurredAt')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colPrevOwner')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colNextOwner')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colEvidenceType')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(events.data ?? []).map((event, index) => (
                          <TableRow key={`${event.action}-${event.occurredAt}-${index}`}>
                            <TableCell>{integrationAuditActionLabel(event.action)}</TableCell>
                            <TableCell className="font-mono text-xs">{event.operatorId ?? '—'}</TableCell>
                            <TableCell className="font-mono text-xs">{event.occurredAt || '—'}</TableCell>
                            <TableCell className="font-mono text-xs">{event.previousOwnerId ?? '—'}</TableCell>
                            <TableCell className="font-mono text-xs">{event.nextOwnerId ?? '—'}</TableCell>
                            <TableCell className="font-mono text-xs">{event.evidenceType || '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
        </>
      )}
    </div>
  )
}

/**
 * Admin 待认领企业与 Owner 认领治理面板（AD09；GI-24/25/26 + GI-27/28★ 草案）。
 *
 * 挂在系统集成接入页（平台级，无 org 段）。策略 A（ADR-000-13 D-8）：Admin 可
 * 列出「待认领」企业并显示认领状态；不得暴露为可被任意管理员直接改 owner——
 * 本面板无任何裸 owner 输入，动作全部证据驱动并留审计。
 * 接线状态：OWNER_CLAIM_BACKEND_WIRED 已翻 true（AD08 联验后，292040e）；
 * 置回 false 时查询不发请求，展示诚实的「未接线」状态（回滚开关，先例=Webhook 面板）。
 */
export function OwnerClaimPanel() {
  const queryClient = useQueryClient()
  const { allowed: canRead, loading: permLoading } = useAdminPermission({ permission: READ_PERMISSION })
  const { allowed: canWrite } = useAdminPermission({ permission: WRITE_PERMISSION })
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE)
  const [claimStatus, setClaimStatus] = useState<OwnerClaimStatus>('pending_claim')
  const [pending, setPending] = useState<ConfirmedClaimAction | null>(null)
  const [reason, setReason] = useState('')
  const [actionError, setActionError] = useState('')
  const [confirmedActionLabel, setConfirmedActionLabel] = useState('')
  const readReady = canRead && !permLoading
  const listKey = ['enterprise_integration', 'owner-claim-organizations']
  const wired = OWNER_CLAIM_BACKEND_WIRED

  const list = useQuery({
    queryKey: [...listKey, claimStatus, page, size],
    queryFn: () => listOwnerClaimOrganizations({ claimStatus, page, size }),
    enabled: wired && readReady,
  })

  const mutation = useMutation({
    mutationFn: async (action: ConfirmedClaimAction) => {
      const org = list.data?.items.find((row) => row.id === action.organizationId)
      if (org === undefined) throw new Error('目标企业不在当前列表')
      const options = { permissions: canWrite ? [WRITE_PERMISSION] : [], idempotencyKey: action.idempotencyKey }
      const evidence = { sourceSystemId: action.evidence.sourceSystemId, externalUserId: action.evidence.externalUserId }
      if (action.kind === 'claim') {
        await claimOrganization(action.organizationId, org, { evidence }, options)
        return
      }
      if (action.kind === 'change') {
        await changeOrganizationOwner(action.organizationId, org, { evidence, reason }, options)
        return
      }
      await transferOrganizationOwner(action.organizationId, org, { evidence, reason }, options)
    },
    onSuccess: (_result, action) => {
      setActionError('')
      setReason('')
      setPending(null)
      setConfirmedActionLabel(
        t('ent.integration.claim.actionCompleted', { action: integrationAuditActionLabel(AUDIT_ACTIONS_BY_KIND[action.kind]) })
      )
      void queryClient.invalidateQueries({ queryKey: listKey })
    },
    onError: (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      setActionError(`${integrationFailureMessage(classifyIntegrationFailure(error))}（${message}）`)
      setConfirmedActionLabel('')
    },
  })

  function beginAction(action: ClaimUiAction) {
    if (!wired || !canWrite || mutation.isPending) return
    setActionError('')
    setConfirmedActionLabel('')
    setReason('')
    setPending({ ...action, idempotencyKey: newIdempotencyKey() })
  }

  function submitPending() {
    if (pending === null) return
    if (pending.kind !== 'claim' && reason.trim().length === 0) {
      setActionError(t('ent.integration.claim.reasonRequired'))
      return
    }
    mutation.mutate(pending)
  }

  const rows = list.data?.items ?? []
  const pendingActionLabel = pending === null ? ''
    : pending.kind === 'claim' ? t('ent.integration.claim.claimAction')
      : pending.kind === 'change' ? t('ent.integration.claim.changeAction')
        : t('ent.integration.claim.transferAction')

  return (
    <Card data-testid="owner-claim-panel">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">{t('ent.integration.claim.panelTitle')}</CardTitle>
        <label className="flex items-center gap-2 text-sm">
          {t('ent.integration.claim.filterLabel')}
          <select
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={claimStatus}
            onChange={(event) => {
              const value = event.currentTarget.value
              if ((OWNER_CLAIM_STATUSES as readonly string[]).includes(value)) {
                setClaimStatus(value as OwnerClaimStatus)
                setPage(1)
              }
            }}
          >
            {OWNER_CLAIM_STATUSES.map((status) => (
              <option key={status} value={status}>{ownerClaimStatusLabel(status)}（{status}）</option>
            ))}
          </select>
        </label>
      </CardHeader>
      <CardContent className="space-y-3">
        {!wired ? (
          <p className="text-sm text-muted-foreground" role="status" data-testid="owner-claim-unwired">
            {t('ent.integration.claim.unwired')}
          </p>
        ) : !readReady ? (
          <p className="text-sm text-muted-foreground" role="status">{t('ent.integration.claim.readPermMissing')}</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">{t('ent.integration.claim.antiPreemption')}</p>
            <p className="text-xs text-muted-foreground">{t('ent.integration.claim.provisionalHint')}</p>
            {actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}
            {confirmedActionLabel && <p className="text-sm text-muted-foreground" role="status">{confirmedActionLabel}</p>}

            {pending !== null && (
              <div className="space-y-2 rounded-md border p-3" data-testid="owner-claim-confirm-box">
                <h3 className="text-sm font-medium">
                  {t('ent.integration.claim.confirmTitle', { action: pendingActionLabel })}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {t(pending.kind === 'claim' ? 'ent.integration.claim.claimConfirm' : 'ent.integration.claim.mutationConfirm', {
                    system: pending.evidence.sourceSystemId,
                    external: pending.evidence.externalUserId,
                  })}
                </p>
                {pending.kind !== 'claim' && (
                  <label className="block space-y-1 text-sm">
                    <span>{t('ent.integration.claim.reasonLabel')}</span>
                    <textarea
                      className="h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      maxLength={512}
                      value={reason}
                      onChange={(event) => setReason(event.currentTarget.value)}
                      data-testid="owner-claim-reason-input"
                    />
                  </label>
                )}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={mutation.isPending}
                    onClick={submitPending}
                    data-testid="owner-claim-confirm-submit"
                  >
                    {t('ent.integration.claim.confirmExecute')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={mutation.isPending}
                    onClick={() => setPending(null)}
                  >
                    {t('ent.integration.claim.confirmCancel')}
                  </Button>
                </div>
              </div>
            )}

            {list.isLoading ? <LoadingState message={t('ent.integration.claim.loading')} />
              : list.isError ? <ErrorState message={t('ent.integration.claim.loadError')} onRetry={() => void list.refetch()} />
                : rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('ent.integration.claim.empty')}</p>
                  : (
                    <Table data-testid="owner-claim-table">
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('ent.integration.claim.colOrg')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colDisplayName')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colClaimStatus')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colOwner')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colEvidence')}</TableHead>
                          <TableHead>{t('ent.integration.claim.colActions')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((row) => (
                          <TableRow key={row.id}>
                            <TableCell className="font-mono text-xs">{row.id}</TableCell>
                            <TableCell>{row.displayName || row.name || '—'}</TableCell>
                            <TableCell>
                              <Badge variant={badgeVariant(row.ownerClaimStatus)} data-testid={`owner-claim-status-${row.id}`}>
                                {ownerClaimStatusLabel(row.ownerClaimStatus)}
                              </Badge>
                            </TableCell>
                            <TableCell className="font-mono text-xs">{row.ownerId ?? '—'}</TableCell>
                            <TableCell className="text-xs">{evidenceLabel(row.directoryOwnerMarker)}</TableCell>
                            <TableCell>
                              <OwnerClaimOrgActions
                                org={row}
                                canWrite={canWrite}
                                wired={wired}
                                disabled={mutation.isPending}
                                onAction={beginAction}
                              />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
            {list.data !== undefined && (
              <DataTablePagination
                page={page}
                pageSize={size}
                total={list.data.total}
                onPageChange={setPage}
                onPageSizeChange={(nextSize) => {
                  setSize(clampPageSize(nextSize))
                  setPage(1)
                }}
                onRefresh={() => void list.refetch()}
                dataUpdatedAt={list.dataUpdatedAt}
              />
            )}
          </>
        )}
        {/* 审计展示位恒可见：未接线时给出诚实说明（不伪造记录）。 */}
        <OwnerClaimAuditSection rows={rows} />
      </CardContent>
    </Card>
  )
}
