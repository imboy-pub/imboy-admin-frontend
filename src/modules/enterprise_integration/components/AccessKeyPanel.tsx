import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, RefreshCw, ShieldOff } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ConfirmDialog, EmptyState, ErrorState, LoadingState } from '@/components/shared'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { getErrorMessage } from '@/lib/errorUtils'
import { t } from '@/i18n'
import { WRITE_PERMISSION } from '../api/contracts'
import {
  accessKeyExpiryLabel,
  accessKeyExpiryState,
  classifyIntegrationFailure,
  integrationFailureMessage,
  integrationWiredOption,
  lastUsedLabel,
  type ApiErrorLike,
  type AccessKeyMeta,
} from '../api/pureFunctions'
import {
  issueKey,
  listKeys,
  newIdempotencyKey,
  revokeKey,
  rotateKey,
} from '../api/public'
import { readOnce } from '../api/secretOnetime'
import { SecretOncePanel } from '@/modules/enterprise_apps/components/SecretOncePanel'

type PendingAction =
  | { kind: 'issue' }
  | { kind: 'rotate'; key: AccessKeyMeta }
  | { kind: 'revoke'; key: AccessKeyMeta }

function toApiError(err: unknown): ApiErrorLike | null {
  return err && typeof err === 'object' ? (err as ApiErrorLike) : null
}

type AccessKeyPanelProps = {
  systemId: string
  /** 系统当前生命周期（archived 时禁写）。 */
  systemArchived: boolean
}

/**
 * 接入密钥治理面板（GI-05/06/07/08）：签发 / 轮换 / 撤销 / 到期 / last-used。
 *
 * - secret **只**经 SecretOncePanel 展示一次（内存仓 readOnce，不来自任何读面）；
 * - 全部写动作要求 `enterprise_business:write` + 二次确认 + 幂等键；
 * - 列表面永不出现明文 secret / digest（服务层熔断 + 白名单投影）。
 */
export function AccessKeyPanel({ systemId, systemArchived }: AccessKeyPanelProps) {
  const queryClient = useQueryClient()
  const { allowed: canWrite } = useAdminPermission({ permission: WRITE_PERMISSION })
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [activeWindow, setActiveWindow] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  // 到期判定基准（react-hooks/purity：Date.now() 是渲染不纯来源，移入 useState
  // 惰性初始化豁免位；fallback now = 最近一次成功 refetch 时刻，对齐 CredentialPanel）。
  const [mountNowMs] = useState(() => Date.now())

  const queryKey = useMemo(() => ['enterprise_integration', 'keys', systemId], [systemId])
  const query = useQuery({
    queryKey,
    queryFn: () => listKeys(systemId),
    enabled: systemId.length > 0,
  })

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey })
  }, [queryClient, queryKey])

  const mutation = useMutation({
    mutationFn: async (action: PendingAction) => {
      const options = { permissions: canWrite ? [WRITE_PERMISSION] : [], idempotencyKey: newIdempotencyKey() }
      if (action.kind === 'issue') {
        const result = await issueKey(systemId, {}, options)
        return result.key.id
      }
      if (action.kind === 'rotate') {
        const result = await rotateKey(systemId, action.key.id, options)
        return result.key.id
      }
      await revokeKey(systemId, action.key.id, options)
      return null
    },
    onSuccess: (keyId) => {
      setActionError(null)
      if (keyId !== null) setActiveWindow(keyId)
      refresh()
    },
    onError: (err: unknown) => {
      const kind = classifyIntegrationFailure(toApiError(err), integrationWiredOption())
      setActionError(`${integrationFailureMessage(kind)}（${getErrorMessage(err)}）`)
    },
    onSettled: () => setPending(null),
  })

  const rows = useMemo(() => query.data ?? [], [query.data])
  const failureKind = query.error
    ? classifyIntegrationFailure(toApiError(query.error), integrationWiredOption())
    : null
  const writeDisabled = systemArchived || !canWrite
  // R09 同款：fallback now = 最近一次成功 refetch 的墙钟；首帧未到退回挂载时刻。
  const nowMs = query.dataUpdatedAt > 0 ? query.dataUpdatedAt : mountNowMs

  const confirmCopy = useMemo(() => {
    if (pending === null) return { title: '', description: '' }
    if (pending.kind === 'issue') {
      return { title: t('ent.integration.issueKeyConfirmTitle'), description: t('ent.integration.issueKeyConfirmDescription') }
    }
    if (pending.kind === 'rotate') {
      return {
        title: t('ent.integration.rotateKeyConfirmTitle'),
        description: t('ent.integration.rotateKeyConfirmDescription', { prefix: pending.key.prefix || t('ent.integration.valueUnknown') }),
      }
    }
    return {
      title: t('ent.integration.revokeKeyConfirmTitle'),
      description: t('ent.integration.revokeKeyConfirmDescription', { prefix: pending.key.prefix || t('ent.integration.valueUnknown') }),
    }
  }, [pending])

  let body
  if (query.isLoading) {
    body = <LoadingState message={t('ent.integration.keysLoadError', { message: '...' })} />
  } else if (failureKind !== null) {
    body = (
      <ErrorState
        message={`${t('ent.integration.keysLoadError', { message: integrationFailureMessage(failureKind) })}`}
        onRetry={() => void query.refetch()}
      />
    )
  } else if (rows.length === 0) {
    body = <EmptyState title={t('ent.integration.keysEmpty')} description="" />
  } else {
    body = (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('ent.integration.colPrefix')}</TableHead>
            <TableHead>{t('ent.integration.colKeyStatus')}</TableHead>
            <TableHead>{t('ent.integration.colExpiresAt')}</TableHead>
            <TableHead>{t('ent.integration.colLastUsed')}</TableHead>
            <TableHead>{t('ent.integration.colCreatedAt')}</TableHead>
            <TableHead className="text-right">{t('ent.integration.colActions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const expiry = accessKeyExpiryState(row, nowMs)
            const revokedOrExpired = expiry === 'revoked' || expiry === 'expired' || expiry === 'unknown'
            return (
              <TableRow key={row.id} data-access-key-id={row.id}>
                <TableCell className="font-mono text-xs">{row.prefix || '-'}</TableCell>
                <TableCell>
                  <Badge
                    variant={expiry === 'active' || expiry === 'noExpiry' ? 'secondary' : 'destructive'}
                    data-testid={`integration-key-expiry-${row.id}`}
                  >
                    {accessKeyExpiryLabel(expiry)}
                  </Badge>
                </TableCell>
                <TableCell className="font-mono text-xs">{row.expiresAt || t('ent.integration.valueNone')}</TableCell>
                <TableCell className="font-mono text-xs">{lastUsedLabel(row.lastUsedAt)}</TableCell>
                <TableCell className="font-mono text-xs">{row.createdAt || '-'}</TableCell>
                <TableCell className="space-x-2 text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled}
                    onClick={() => setPending({ kind: 'rotate', key: row })}
                    data-testid={`integration-key-rotate-${row.id}`}
                  >
                    <RefreshCw className="mr-1 h-3.5 w-3.5" />
                    {t('ent.integration.rotateKeyButton')}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={writeDisabled || revokedOrExpired}
                    onClick={() => setPending({ kind: 'revoke', key: row })}
                    data-testid={`integration-key-revoke-${row.id}`}
                  >
                    <ShieldOff className="mr-1 h-3.5 w-3.5" />
                    {t('ent.integration.revokeKeyButton')}
                  </Button>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    )
  }

  return (
    <Card data-testid="integration-access-key-panel">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">{t('ent.integration.keysPanelTitle')}</CardTitle>
        <Button
          size="sm"
          disabled={writeDisabled || mutation.isPending || systemId.length === 0}
          onClick={() => setPending({ kind: 'issue' })}
          data-testid="integration-key-issue"
        >
          <KeyRound className="mr-1 h-4 w-4" />
          {t('ent.integration.issueKeyButton')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!canWrite && (
          <p className="text-xs text-muted-foreground" data-testid="integration-key-readonly-hint">
            {t('ent.integration.readonlyHint', { permission: WRITE_PERMISSION })}
          </p>
        )}
        {systemArchived && (
          <p className="text-xs text-destructive" data-testid="integration-key-archived-hint">
            {t('ent.integration.archivedHint')}
          </p>
        )}
        {actionError !== null && (
          <p className="text-xs text-destructive" role="alert" data-testid="integration-key-action-error">
            {actionError}
          </p>
        )}
        {activeWindow !== null && (
          <SecretOncePanel
            credentialId={activeWindow}
            onDismissed={() => {
              if (readOnce(activeWindow) === null) setActiveWindow(null)
            }}
          />
        )}
        {body}
      </CardContent>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
        title={confirmCopy.title}
        description={confirmCopy.description}
        confirmText={t('ent.integration.confirmExecute')}
        variant={pending?.kind === 'revoke' ? 'destructive' : 'default'}
        loading={mutation.isPending}
        onConfirm={() => {
          if (pending !== null) mutation.mutate(pending)
        }}
      />
    </Card>
  )
}
