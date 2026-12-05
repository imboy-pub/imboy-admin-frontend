import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ConfirmDialog, ErrorState, LoadingState } from '@/components/shared'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { t } from '@/i18n'
import type { EntityId } from '@/types/common'
import { DEFAULT_PAGE_SIZE, WRITE_PERMISSION } from '../api/contracts'
import { classifyIntegrationFailure, integrationAuditActionLabel, integrationFailureMessage } from '../api/pureFunctions'
import { newIdempotencyKey } from '../api/public'
import { DELIVERY_STATUSES, WEBHOOK_BACKEND_WIRED, WEBHOOK_REPLAY_ROLE, type DeliveryStatus, type WebhookSourceKind } from '../api/webhookContracts'
import { isAmbiguousWebhookFailure, isReplayableDelivery, type WebhookDelivery } from '../api/webhookPureFunctions'
import { listWebhookDeliveries, replayWebhookDelivery } from '../api/webhookPublic'

const STATUS_LABELS = {
  success: 'ent.integration.webhook.deliverySuccess',
  retry: 'ent.integration.webhook.deliveryRetry',
  dead: 'ent.integration.webhook.deliveryDead',
  pending: 'ent.integration.webhook.deliveryPending',
} as const

type SourceFilter = 'system' | 'application' | ''
type ReplayIntent = { delivery: WebhookDelivery; idempotencyKey: string }

export function WebhookDeliveryPanel({ systemId }: { systemId: EntityId }) {
  const { allowed: canReplay } = useAdminPermission({ permission: WRITE_PERMISSION, roles: [WEBHOOK_REPLAY_ROLE] })
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<DeliveryStatus | undefined>()
  const [source, setSource] = useState<SourceFilter>('system')
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE)
  const [cursors, setCursors] = useState<(string | null)[]>([null])
  const [details, setDetails] = useState<EntityId | null>(null)
  const [pending, setPending] = useState<ReplayIntent | null>(null)
  const [retryReplay, setRetryReplay] = useState<ReplayIntent | null>(null)
  const [actionError, setActionError] = useState('')
  const [replayQueued, setReplayQueued] = useState(false)
  const cursor = cursors[cursors.length - 1] ?? null
  const sourceKind: WebhookSourceKind | undefined = source === 'system' ? 'integration_system' : source || undefined
  const sourceId = source === 'system' ? systemId : undefined
  const queryKey = ['enterprise_integration', 'webhook-deliveries']

  function resetPage() {
    setCursors([null])
    setDetails(null)
  }

  const query = useQuery({
    queryKey: [...queryKey, sourceKind, sourceId, status, size, cursor],
    queryFn: () => listWebhookDeliveries({ sourceKind, sourceId, status, size, cursor }),
    enabled: WEBHOOK_BACKEND_WIRED,
  })

  const replay = useMutation({
    mutationFn: ({ delivery, idempotencyKey }: ReplayIntent) =>
      replayWebhookDelivery(delivery.id, {
        permissions: canReplay ? [WRITE_PERMISSION] : [], idempotencyKey,
      }),
    onSuccess: () => {
      setReplayQueued(true)
      setActionError('')
      setRetryReplay(null)
      void queryClient.invalidateQueries({ queryKey })
    },
    onError: (error, intent) => {
      setRetryReplay(isAmbiguousWebhookFailure(error) ? intent : null)
      setActionError(integrationFailureMessage(classifyIntegrationFailure(error)))
    },
    onSettled: () => setPending(null),
  })

  const currentPage = query.data
  const nextCursor = currentPage?.nextCursor ?? null
  const selected = currentPage?.items.find((row) => row.id === details)

  return (
    <Card data-testid="integration-webhook-delivery-panel">
      <CardHeader><CardTitle className="text-base">{t('ent.integration.webhook.deliveryTitle')}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {!WEBHOOK_BACKEND_WIRED ? (
          <p className="text-sm text-muted-foreground" role="status">{t('ent.integration.webhook.unwired')}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2">
                {t('ent.integration.webhook.system')}
                <select
                  className="h-9 rounded-md border border-input bg-background px-3"
                  value={source}
                  onChange={(event) => {
                    const selection = event.currentTarget.value
                    setSource(selection === 'application' || selection === 'system' ? selection : '')
                    resetPage()
                  }}
                >
                  <option value="system">{t('ent.integration.webhook.currentSystem')}</option>
                  <option value="">{t('ent.integration.webhook.allSources')}</option>
                  <option value="application">Application</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                {t('ent.integration.webhook.status')}
                <select
                  className="h-9 rounded-md border border-input bg-background px-3"
                  value={status ?? ''}
                  onChange={(event) => {
                    const selection = event.currentTarget.value
                    setStatus(DELIVERY_STATUSES.find((value) => value === selection))
                    resetPage()
                  }}
                >
                  <option value="">{t('ent.integration.webhook.all')}</option>
                  {DELIVERY_STATUSES.map((value) => <option key={value} value={value}>{t(STATUS_LABELS[value])}</option>)}
                </select>
              </label>
              <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
                {t('ent.integration.webhook.refresh')}
              </Button>
            </div>

            {actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}
            {replayQueued && <p className="text-sm text-muted-foreground" role="status">
              {t('ent.integration.webhook.replayQueued', { action: integrationAuditActionLabel('integration_webhook_replay_issued') })}
            </p>}
            {retryReplay !== null && canReplay && (
              <Button size="sm" variant="outline" disabled={replay.isPending} onClick={() => setPending(retryReplay)}>
                {t('ent.integration.webhook.retryRequest')}
              </Button>
            )}
            {query.isLoading ? <LoadingState message={t('ent.integration.webhook.loading')} />
              : query.isError ? <ErrorState message={t('ent.integration.webhook.loadError')} onRetry={() => void query.refetch()} />
              : currentPage?.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('ent.integration.webhook.deliveriesEmpty')}</p>
              ) : currentPage && (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('ent.integration.webhook.events')}</TableHead>
                      <TableHead>{t('ent.integration.webhook.system')}</TableHead>
                      <TableHead>{t('ent.integration.webhook.status')}</TableHead>
                      <TableHead>{t('ent.integration.webhook.attempts')}</TableHead>
                      <TableHead>{t('ent.integration.webhook.actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {currentPage.items.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{row.eventType}</TableCell>
                        <TableCell>{row.sourceDisplay}</TableCell>
                        <TableCell>{t(STATUS_LABELS[row.status])}</TableCell>
                        <TableCell>{row.attemptCount}</TableCell>
                        <TableCell>
                          <div className="flex gap-2">
                            <Button size="sm" variant="outline" onClick={() => setDetails(details === row.id ? null : row.id)}>
                              {t('ent.integration.webhook.details')}
                            </Button>
                            {canReplay && isReplayableDelivery(row.status) && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={replay.isPending || retryReplay !== null}
                                onClick={() => {
                                  setActionError('')
                                  setReplayQueued(false)
                                  setPending({ delivery: row, idempotencyKey: newIdempotencyKey() })
                                }}
                                data-testid={`integration-webhook-delivery-replay-${row.id}`}
                              >
                                {t('ent.integration.webhook.replay')}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            {selected && (
              <dl className="grid gap-2 rounded-md border p-3 text-sm md:grid-cols-[auto_1fr]">
                {[
                  [t('ent.integration.webhook.deliveryId'), selected.id],
                  [t('ent.integration.webhook.host'), selected.host],
                  [t('ent.integration.webhook.generation'), selected.endpointGeneration],
                  [t('ent.integration.webhook.createdAt'), selected.createdAt],
                  [t('ent.integration.webhook.nextRetry'), selected.nextRetryAt ?? '—'],
                  [t('ent.integration.webhook.replayOf'), selected.replayOf ?? '—'],
                ].map(([label, value]) => (
                  <div key={label} className="md:contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="break-all">{value}</dd>
                  </div>
                ))}
              </dl>
            )}

            {/* CURSOR-V2 没有总数。沿用页大小交互，仅允许按签发游标前后翻页。 */}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-2">
                {t('ent.integration.webhook.pageSize')}
                <select
                  className="h-9 rounded-md border border-input bg-background px-3"
                  value={size}
                  onChange={(event) => {
                    setSize(Number(event.currentTarget.value))
                    resetPage()
                  }}
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </label>
              <Button
                size="sm"
                variant="outline"
                disabled={cursors.length === 1 || query.isFetching}
                onClick={() => {
                  setCursors(cursors.slice(0, -1))
                  setDetails(null)
                }}
              >{t('ent.integration.webhook.previous')}</Button>
              <Button
                size="sm"
                variant="outline"
                disabled={nextCursor === null || query.isFetching}
                onClick={() => {
                  if (nextCursor !== null && !cursors.includes(nextCursor)) {
                    setCursors([...cursors, nextCursor])
                    setDetails(null)
                  }
                }}
              >{t('ent.integration.webhook.next')}</Button>
            </div>
          </>
        )}
      </CardContent>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => { if (!open) setPending(null) }}
        title={t('ent.integration.webhook.replay')}
        description={t('ent.integration.webhook.replayConfirm')}
        confirmText={t('ent.integration.webhook.replay')}
        loading={replay.isPending}
        onConfirm={() => {
          if (pending !== null && canReplay && isReplayableDelivery(pending.delivery.status)) replay.mutate(pending)
        }}
      />
    </Card>
  )
}
