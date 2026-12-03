import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ConfirmDialog, DataTablePagination, ErrorState, LoadingState } from '@/components/shared'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { t } from '@/i18n'
import { SecretOncePanel } from '@/modules/enterprise_apps/components/SecretOncePanel'
import type { EntityId } from '@/types/common'
import { DEFAULT_PAGE_SIZE, WRITE_PERMISSION, clampPageSize } from '../api/contracts'
import { bindingExpiryState, classifyIntegrationFailure, integrationAuditActionLabel, integrationFailureMessage } from '../api/pureFunctions'
import { listBindings, newIdempotencyKey } from '../api/public'
import { dismissOnce } from '../api/secretOnetime'
import { WEBHOOK_BACKEND_WIRED, WEBHOOK_EVENTS, type WebhookEvent, type WebhookStatus } from '../api/webhookContracts'
import { createWebhook, deleteWebhook, getWebhookDetail, listWebhooks, rotateWebhookKey, setWebhookStatus } from '../api/webhookPublic'
import { isAmbiguousWebhookFailure, webhookCreateBody, type WebhookView } from '../api/webhookPureFunctions'

type ConfigAction =
  | { kind: 'create'; organizationId: EntityId; url: string; events: WebhookEvent[] }
  | { kind: 'rotate' | 'toggle' | 'delete'; webhook: WebhookView }

type ConfirmedAction = ConfigAction & { idempotencyKey: string }

const auditActionsByChange = {
  create: 'integration_webhook_config_created',
  rotate: 'integration_webhook_key_rotated',
  toggle: 'integration_webhook_status_changed',
  delete: 'integration_webhook_config_deleted',
} as const

type SecretWindow = { credentialId: string; windowId: number }

const selectClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm'

async function listEligibleOrganizations(systemId: EntityId) {
  const size = 100
  const first = await listBindings({ systemId, state: 'confirmed', page: 1, size })
  const pages = [first]
  for (let page = 2; page <= Math.ceil(first.total / size); page += 1) {
    pages.push(await listBindings({ systemId, state: 'confirmed', page, size }))
  }
  const now = Date.now()
  const organizations = new Map<EntityId, string>()
  for (const row of pages.flatMap((page) => page.items)) {
    if (row.organizationId !== null && row.bindingState === 'confirmed' && row.enabled === true) {
      const expiry = bindingExpiryState(row, now)
      if (expiry === 'active' || expiry === 'noExpiry') {
        organizations.set(row.organizationId, row.orgDisplayName || row.organizationId)
      }
    }
  }
  return [...organizations]
}

export function WebhookConfigPanel({ systemId, systemActive }: { systemId: EntityId; systemActive: boolean }) {
  const queryClient = useQueryClient()
  const { allowed: canWrite } = useAdminPermission({ permission: WRITE_PERMISSION })
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE)
  const [status, setStatus] = useState<WebhookStatus | undefined>()
  const [editing, setEditing] = useState(false)
  const [detailId, setDetailId] = useState<EntityId | null>(null)
  const [organizationId, setOrganizationId] = useState<EntityId>('')
  const urlInput = useRef<HTMLInputElement>(null)
  const [events, setEvents] = useState<WebhookEvent[]>([])
  const [pending, setPending] = useState<ConfirmedAction | null>(null)
  const [retryAction, setRetryAction] = useState<ConfirmedAction | null>(null)
  const [secretWindow, setSecretWindow] = useState<SecretWindow | null>(null)
  const [actionError, setActionError] = useState('')
  const [confirmedActionLabel, setConfirmedActionLabel] = useState('')
  const mounted = useRef(false)
  const shownSecret = useRef<string | null>(null)
  const editable = WEBHOOK_BACKEND_WIRED && canWrite && systemActive
  const listKey = ['enterprise_integration', 'webhook-configs', systemId]
  const detailKey = ['enterprise_integration', 'webhook-config-detail', systemId]

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (shownSecret.current !== null) {
        dismissOnce(shownSecret.current)
        shownSecret.current = null
      }
    }
  }, [])

  const list = useQuery({
    queryKey: [...listKey, page, size, status],
    queryFn: () => listWebhooks(systemId, { page, size, status }),
    enabled: WEBHOOK_BACKEND_WIRED,
  })
  const detail = useQuery({
    queryKey: [...detailKey, detailId],
    queryFn: () => detailId === null ? null : getWebhookDetail(systemId, detailId),
    enabled: WEBHOOK_BACKEND_WIRED && detailId !== null,
  })
  const organizations = useQuery({
    queryKey: ['enterprise_integration', 'webhook-eligible-organizations', systemId],
    queryFn: () => listEligibleOrganizations(systemId),
    enabled: editable && editing,
    staleTime: 0,
  })

  const change = useMutation({
    mutationFn: async (action: ConfirmedAction) => {
      if (!editable) throw new Error('Webhook 配置当前不可修改')
      const options = { permissions: [WRITE_PERMISSION], idempotencyKey: action.idempotencyKey }
      if (action.kind === 'create') return createWebhook(systemId, action, options)
      const { webhook } = action
      if (action.kind === 'rotate') return rotateWebhookKey(systemId, webhook.id, options)
      if (action.kind === 'delete') await deleteWebhook(systemId, webhook.id, webhook.version, options)
      else {
        const nextStatus = webhook.status === 'enabled' ? 'disabled' : 'enabled'
        await setWebhookStatus(systemId, webhook.id, nextStatus, webhook.version, options)
      }
      return null
    },
    onSuccess: (result, action) => {
      if (!mounted.current) {
        if (result !== null) dismissOnce(result.credentialId)
        return
      }
      if (result !== null) {
        if (shownSecret.current !== null && shownSecret.current !== result.credentialId) {
          dismissOnce(shownSecret.current)
        }
        shownSecret.current = result.credentialId
        setSecretWindow(result)
      }
      if (action.kind === 'create') {
        setEditing(false)
        setPage(1)
        setOrganizationId('')
        setEvents([])
      }
      if (action.kind === 'delete') {
        setPage(1)
        setDetailId(null)
      }
      setRetryAction(null)
      setActionError('')
      setConfirmedActionLabel(integrationAuditActionLabel(auditActionsByChange[action.kind]))
      void queryClient.invalidateQueries({ queryKey: listKey })
      void queryClient.invalidateQueries({ queryKey: detailKey })
    },
    onError: (error, action) => {
      setRetryAction(
        (action.kind === 'create' || action.kind === 'rotate') && isAmbiguousWebhookFailure(error) ? action : null
      )
      setActionError(integrationFailureMessage(classifyIntegrationFailure(error)))
      setConfirmedActionLabel('')
    },
    onSettled: () => setPending(null),
  })

  const rows = list.data?.items ?? []
  function beginAction(action: ConfigAction) {
    if (editable && !change.isPending && retryAction === null) {
      setPending({ ...action, idempotencyKey: newIdempotencyKey() })
    }
  }

  function requestCreation() {
    if (!editable || organizations.isFetching || organizations.isError) return
    if (!organizations.data?.some(([id]) => id === organizationId)) return
    const action = { kind: 'create', organizationId, url: urlInput.current?.value ?? '', events } as const
    try {
      webhookCreateBody(action)
      setActionError('')
      beginAction(action)
    } catch {
      setActionError(t('ent.integration.webhook.invalidForm'))
    }
  }

  const actionLabel = pending?.kind === 'create' ? t('ent.integration.webhook.create')
    : pending?.kind === 'rotate' ? t('ent.integration.webhook.rotate')
    : pending?.kind === 'delete' ? t('ent.integration.webhook.remove')
    : pending?.webhook.status === 'enabled' ? t('ent.integration.webhook.disable') : t('ent.integration.webhook.enable')

  return (
    <Card data-testid="integration-webhook-config-panel">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">{t('ent.integration.webhook.configTitle')}</CardTitle>
        <Button
          size="sm"
          disabled={!editable || editing || change.isPending || retryAction !== null}
          onClick={() => setEditing(true)}
          data-testid="integration-webhook-create"
        >
          {t('ent.integration.webhook.create')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {!WEBHOOK_BACKEND_WIRED ? (
          <p className="text-sm text-muted-foreground" role="status">{t('ent.integration.webhook.unwired')}</p>
        ) : (
          <>
            {actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}
            {confirmedActionLabel && (
              <p className="text-sm text-muted-foreground" role="status">
                {t('ent.integration.webhook.actionCompleted', { action: confirmedActionLabel })}
              </p>
            )}
            {retryAction !== null && (
              <Button size="sm" variant="outline" disabled={!editable || change.isPending} onClick={() => setPending(retryAction)}>
                {t('ent.integration.webhook.retryRequest')}
              </Button>
            )}
            <label className="flex w-fit items-center gap-2 text-sm">
              {t('ent.integration.webhook.status')}
              <select
                className={selectClass}
                value={status ?? ''}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  setStatus(value === 'enabled' || value === 'disabled' ? value : undefined)
                  setPage(1)
                }}
              >
                <option value="">{t('ent.integration.webhook.all')}</option>
                <option value="enabled">{t('ent.integration.webhook.enabled')}</option>
                <option value="disabled">{t('ent.integration.webhook.disabled')}</option>
              </select>
            </label>

            {list.isLoading ? <LoadingState message={t('ent.integration.webhook.loading')} />
              : list.isError ? <ErrorState message={t('ent.integration.webhook.loadError')} onRetry={() => void list.refetch()} />
              : rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('ent.integration.webhook.empty')}</p>
              : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('ent.integration.webhook.organization')}</TableHead>
                      <TableHead>{t('ent.integration.webhook.system')}</TableHead>
                      <TableHead>{t('ent.integration.webhook.status')}</TableHead>
                      <TableHead>{t('ent.integration.webhook.actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="font-mono">{row.organizationId}</TableCell>
                        <TableCell>{row.systemDisplayName}</TableCell>
                        <TableCell>{t(row.status === 'enabled' ? 'ent.integration.webhook.enabled' : 'ent.integration.webhook.disabled')}</TableCell>
                        <TableCell>
                          <Button type="button" size="sm" variant="outline" onClick={() => setDetailId(row.id)}>
                            {t('ent.integration.webhook.details')}
                          </Button>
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

            {detailId !== null && (
              <div className="space-y-2 rounded-md border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-medium">{t('ent.integration.webhook.details')}</h3>
                  <Button size="sm" variant="ghost" onClick={() => setDetailId(null)}>{t('ent.integration.webhook.close')}</Button>
                </div>
                {detail.isLoading && <LoadingState message={t('ent.integration.webhook.loading')} />}
                {detail.isError && <ErrorState message={t('ent.integration.webhook.loadError')} onRetry={() => void detail.refetch()} />}
                {detail.data && (
                  <>
                    <dl className="grid gap-2 md:grid-cols-[auto_1fr]">
                      {[
                        [t('ent.integration.webhook.organization'), detail.data.organizationId],
                        [t('ent.integration.webhook.address'), detail.data.url],
                        [t('ent.integration.webhook.events'), detail.data.events.join('、')],
                        [t('ent.integration.webhook.generation'), detail.data.endpointGeneration],
                        [t('ent.integration.webhook.version'), detail.data.version],
                        [t('ent.integration.webhook.lastRotated'), detail.data.lastRotatedAt ?? '—'],
                        [t('ent.integration.webhook.createdAt'), detail.data.createdAt],
                        [t('ent.integration.webhook.updatedAt'), detail.data.updatedAt],
                      ].map(([label, value]) => (
                        <div key={label} className="md:contents">
                          <dt className="text-muted-foreground">{label}</dt>
                          <dd className="break-all">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    <div className="flex flex-wrap gap-2">
                      {([
                        ['rotate', t('ent.integration.webhook.rotate')],
                        ['toggle', t(detail.data.status === 'enabled' ? 'ent.integration.webhook.disable' : 'ent.integration.webhook.enable')],
                        ['delete', t('ent.integration.webhook.remove')],
                      ] as const).map(([kind, label]) => {
                        const webhook = detail.data
                        return webhook && (
                          <Button
                            key={kind}
                            size="sm"
                            variant={kind === 'delete' ? 'destructive' : 'outline'}
                            disabled={!editable || change.isPending || detail.isFetching || retryAction !== null}
                            onClick={() => beginAction({ kind, webhook })}
                          >
                            {label}
                          </Button>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {editing && (
              <form
                className="space-y-3 rounded-md border p-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  requestCreation()
                }}
              >
                <label className="block space-y-1 text-sm">
                  <span>{t('ent.integration.webhook.organization')}</span>
                  <select
                    className={`${selectClass} block w-full`}
                    disabled={organizations.isFetching || organizations.isError}
                    value={organizationId}
                    required
                    onChange={(event) => setOrganizationId(event.currentTarget.value)}
                  >
                    <option value="">{t('ent.integration.webhook.chooseOrganization')}</option>
                    {organizations.data?.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </label>
                {organizations.isError && <ErrorState message={t('ent.integration.webhook.loadError')} onRetry={() => void organizations.refetch()} />}
                <label className="block space-y-1 text-sm">
                  <span>{t('ent.integration.webhook.address')}</span>
                  <Input ref={urlInput} type="url" placeholder="https://" required />
                </label>
                <fieldset className="space-y-1 text-sm">
                  <legend>{t('ent.integration.webhook.events')}</legend>
                  <div className="grid gap-1 md:grid-cols-2">
                    {WEBHOOK_EVENTS.map((name) => (
                      <label key={name} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={events.includes(name)}
                          onChange={(event) => setEvents(event.currentTarget.checked ? [...events, name] : events.filter((value) => value !== name))}
                        />
                        <span>{name}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="flex gap-2">
                  <Button type="submit" size="sm" disabled={!editable || events.length === 0 || organizations.isFetching || organizations.isError || retryAction !== null}>
                    {t('ent.integration.webhook.create')}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>
                    {t('ent.integration.webhook.close')}
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
        {secretWindow !== null && <SecretOncePanel key={secretWindow.windowId} credentialId={secretWindow.credentialId} />}
      </CardContent>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => { if (!open) setPending(null) }}
        title={actionLabel}
        description={t(pending?.kind === 'delete' ? 'ent.integration.webhook.removeConfirm' : 'ent.integration.webhook.confirm')}
        confirmText={actionLabel}
        loading={change.isPending}
        variant={pending?.kind === 'delete' ? 'destructive' : 'default'}
        onConfirm={() => { if (pending !== null) change.mutate(pending) }}
      />
    </Card>
  )
}
