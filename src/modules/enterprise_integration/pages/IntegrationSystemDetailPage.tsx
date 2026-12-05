import { useCallback, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { buttonVariants, Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ConfirmDialog, EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/shared'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { getErrorMessage } from '@/lib/errorUtils'
import { t } from '@/i18n'
import { READ_PERMISSION, SYSTEM_STATUS_LABELS, WRITE_PERMISSION, type SystemStatus } from '../api/contracts'
import {
  classifyIntegrationFailure,
  integrationFailureMessage,
  integrationWiredOption,
  nextAllowedSystemStatuses,
  systemStatusLabel,
  toSystemStatus,
  type ApiErrorLike,
} from '../api/pureFunctions'
import { changeSystemStatus, getSystemDetail, newIdempotencyKey } from '../api/public'
import { hasVisibleSecret } from '../api/secretOnetime'
import { SecretOncePanel } from '@/modules/enterprise_apps/components/SecretOncePanel'
import { AccessKeyPanel } from '../components/AccessKeyPanel'
import { SystemBindingPanel } from '../components/SystemBindingPanel'
import { SystemDisplayNamePanel } from '../components/SystemDisplayNamePanel'
import { WebhookConfigPanel } from '../components/WebhookConfigPanel'
import { WebhookDeliveryPanel } from '../components/WebhookDeliveryPanel'

function toApiError(err: unknown): ApiErrorLike | null {
  return err && typeof err === 'object' ? (err as ApiErrorLike) : null
}

/**
 * Admin 第三方系统集成接入 — 系统详情（`/enterprise/integration-systems/:id`）。
 *
 * 组合：生命周期（GI-04，CAS）→ 接入密钥（GI-05..08，secret 一次性）。
 * 绑定治理面板（GI-09..13，AD03）、展示名受控修改（GI-15，AD05）挂载于同页。
 */
export function IntegrationSystemDetailPage() {
  const params = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  const systemId = (params.id ?? '').trim()
  const scopeReady = systemId.length > 0

  // AD11：消费创建流导航的 ?reveal=（IntegrationSystemsPage GI-02 成功后写入；
  // 窗口号=issued.key.id，BE19 GI-02 形状下即 system id）。挂载期一次性判定
  // （lazy initializer，非 effect）：hasVisibleSecret 非破坏性窥探——窗口在
  // （未销毁）才挂一次性面板；null/过期/刷新后静默（防 URL 直敲重放——内存仓
  // 一次性语义不变）。销毁后保持挂载展示墓碑（onDismissed 有意不清态）。
  const [revealCredentialId] = useState<string | null>(() => {
    const reveal = (searchParams.get('reveal') ?? '').trim()
    return reveal.length > 0 && hasVisibleSecret(reveal) ? reveal : null
  })

  const { allowed: canWrite } = useAdminPermission({ permission: WRITE_PERMISSION })

  const query = useQuery({
    queryKey: ['enterprise_integration', 'system', systemId],
    queryFn: () => getSystemDetail(systemId),
    enabled: scopeReady,
  })

  const queryClient = useQueryClient()
  const [pendingStatus, setPendingStatus] = useState<SystemStatus | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const statusMutation = useMutation({
    mutationFn: async (target: SystemStatus) => {
      const detail = query.data
      if (!detail) throw new Error('系统详情未加载')
      return changeSystemStatus(
        systemId,
        { currentStatus: detail.status, target, expectedVersion: detail.configurationVersion },
        { permissions: canWrite ? [WRITE_PERMISSION] : [], idempotencyKey: newIdempotencyKey() }
      )
    },
    onSuccess: () => {
      setActionError(null)
      void queryClient.invalidateQueries({ queryKey: ['enterprise_integration', 'system', systemId] })
      void queryClient.invalidateQueries({ queryKey: ['enterprise_integration', 'systems'] })
    },
    onError: (err: unknown) => {
      const kind = classifyIntegrationFailure(toApiError(err), integrationWiredOption())
      setActionError(`${integrationFailureMessage(kind)}（${getErrorMessage(err)}）`)
    },
    onSettled: () => setPendingStatus(null),
  })

  const refetch = useCallback(() => {
    void query.refetch()
  }, [query])

  const detail = query.data
  const failureKind = query.error
    ? classifyIntegrationFailure(toApiError(query.error), integrationWiredOption())
    : null
  const allowedTargets = detail === undefined ? [] : nextAllowedSystemStatuses(detail.status)
  const archived = detail !== undefined && detail.status === 'archived'

  return (
    <div className="space-y-4" data-page="integration-system-detail">
      <PageHeader
        title={t('ent.integration.detailTitle')}
        description={t('ent.integration.detailPermDescription', { read: READ_PERMISSION, write: WRITE_PERMISSION })}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}
          to="/enterprise/integration-systems"
        >
          <ArrowLeft className="mr-1 h-4 w-4" />
          {t('ent.integration.backToList')}
        </Link>
        <span className="font-mono text-xs text-muted-foreground">system_id={systemId || t('ent.integration.systemIdMissingShort')}</span>
      </div>

      {/* AD11：创建流一次性 secret 窗口（?reveal= 消费；销毁后挂墓碑，null/过期静默） */}
      {revealCredentialId !== null && (
        <SecretOncePanel
          credentialId={revealCredentialId}
          onDismissed={() => {
            // 有意不清 revealCredentialId：销毁后保持挂载展示墓碑（一次性不可再显语义）
          }}
        />
      )}

      {!scopeReady ? (
        <EmptyState
          title={t('ent.integration.missingSystemIdTitle')}
          description={t('ent.integration.missingSystemIdDescription')}
        />
      ) : query.isLoading ? (
        <LoadingState message={t('ent.integration.listLoadError', { message: '...' })} />
      ) : failureKind !== null || detail === undefined ? (
        <ErrorState
          message={t('ent.integration.listLoadError', {
            message: integrationFailureMessage(failureKind ?? 'unknown'),
          })}
          onRetry={refetch}
        />
      ) : (
        <>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">{detail.displayName || detail.name || t('ent.integration.unnamedSystem')}</CardTitle>
              <Badge
                variant={detail.status === 'active' ? 'secondary' : detail.status === 'unknown' ? 'destructive' : 'outline'}
                data-testid="integration-system-detail-status"
              >
                {systemStatusLabel(detail.status)}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-1 text-xs text-muted-foreground">
              <p className="font-mono">name: {detail.name || '-'}</p>
              <p className="font-mono">configuration_version: {detail.configurationVersion}</p>
              <p className="font-mono">created_at: {detail.createdAt || '-'}</p>
              <p className="font-mono">updated_at: {detail.updatedAt || '-'}</p>
            </CardContent>
          </Card>

          <Card data-testid="integration-lifecycle-card">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">{t('ent.integration.lifecycleCardTitle')}</CardTitle>
              <div className="flex gap-2">
                {allowedTargets.map((target) => (
                  <Button
                    key={target}
                    size="sm"
                    variant={target === 'archived' ? 'destructive' : 'outline'}
                    disabled={!canWrite || archived || statusMutation.isPending}
                    onClick={() => setPendingStatus(target)}
                    data-testid={`integration-status-to-${target}`}
                  >
                    → {SYSTEM_STATUS_LABELS[target]}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {actionError !== null && (
                <p className="text-xs text-destructive" role="alert" data-testid="integration-status-action-error">
                  {actionError}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {detail.status === 'unknown'
                  ? t('ent.integration.unknownStatusHint')
                  : t('ent.integration.lifecycleHint', {
                      current: systemStatusLabel(toSystemStatus(detail.status)),
                      allowed: allowedTargets.map((s) => SYSTEM_STATUS_LABELS[s]).join(' / ') || t('ent.integration.terminalState'),
                    })}
              </p>
            </CardContent>
          </Card>

          <AccessKeyPanel systemId={systemId} systemArchived={archived} />

          {/* AD05：System 发送者展示名受控修改（GI-15 / BE08 §D v0.9 草案；
              创建即登记无「未配置」态，修改走 CAS expected_version 必填；
              BE08 未实现时诚实失败） */}
          <SystemDisplayNamePanel system={detail} />

          {/* AD03：企业来源绑定治理（GI-09..13 + GI-14 delta 候选；BE02 未实现时诚实失败） */}
          <SystemBindingPanel systemId={systemId} />
          <WebhookConfigPanel key={`webhook-config-${systemId}`} systemId={systemId} systemActive={detail.status === 'active'} />
          <WebhookDeliveryPanel key={`webhook-delivery-${systemId}`} systemId={systemId} />
        </>
      )}

      <ConfirmDialog
        open={pendingStatus !== null}
        onOpenChange={(open) => {
          if (!open) setPendingStatus(null)
        }}
        title={t('ent.integration.statusChangeConfirmTitle')}
        description={t('ent.integration.statusChangeConfirmDescription', {
          target: pendingStatus === null ? '' : SYSTEM_STATUS_LABELS[pendingStatus],
        })}
        confirmText={t('ent.integration.confirmExecute')}
        variant={pendingStatus === 'archived' ? 'destructive' : 'default'}
        loading={statusMutation.isPending}
        onConfirm={() => {
          if (pendingStatus !== null) statusMutation.mutate(pendingStatus)
        }}
      />
    </div>
  )
}
