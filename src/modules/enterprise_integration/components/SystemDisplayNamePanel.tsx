import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useAdminPermission } from '@/hooks/useAdminPermission'
import { getErrorMessage } from '@/lib/errorUtils'
import { t } from '@/i18n'
import { WRITE_PERMISSION } from '../api/contracts'
import { SYSTEM_DISPLAY_BACKEND_WIRED } from '../api/displayNameContracts'
import {
  assertDisplayNameChangeAllowed,
  displayNameWiredOption,
} from '../api/displayNamePureFunctions'
import { newIdempotencyKey, updateSystemDisplayName } from '../api/displayNamePublic'
import {
  classifyIntegrationFailure,
  integrationFailureMessage,
  validateSystemDisplayName,
  type ApiErrorLike,
  type SystemDetail,
} from '../api/pureFunctions'

function toApiError(err: unknown): ApiErrorLike | null {
  return err && typeof err === 'object' ? (err as ApiErrorLike) : null
}

/**
 * System 发送者展示名受控修改面板（AD05；GI-15 / BE08 §D v0.9 provisional）。
 *
 * 语义（ADR-05 / PRD §3.6）：display_name 创建即登记（GI-02 必填 1..256），
 * 本面板是**唯一**的受控修改入口（CAS `expected_version` 必填，409 归
 * `version_conflict` 分类）；请求体结构上仅含 `display_name` 与
 * `expected_version`（R1-b-A 五别名熔断兜底）。
 * 接线状态：SYSTEM_DISPLAY_BACKEND_WIRED 已翻 true（AD08 联验后，292040e）；
 * 置回 false 时编辑入口禁用并展示诚实「未接线」说明，不发起任何请求、不伪造
 * 数据（回滚开关，先例=OwnerClaimPanel）。
 */
export function SystemDisplayNamePanel({ system }: { system: SystemDetail }) {
  const queryClient = useQueryClient()
  const { allowed: canWrite } = useAdminPermission({ permission: WRITE_PERMISSION })
  const wired = SYSTEM_DISPLAY_BACKEND_WIRED
  const lifecycleWritable = system.status !== 'unknown' && system.status !== 'archived'

  const [editOpen, setEditOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [successNotice, setSuccessNotice] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: async (input: { displayName: string; idempotencyKey: string }) =>
      updateSystemDisplayName(
        system.id,
        { status: system.status, displayName: system.displayName },
        { displayName: input.displayName, expectedVersion: system.configurationVersion },
        { permissions: canWrite ? [WRITE_PERMISSION] : [], idempotencyKey: input.idempotencyKey }
      ),
    onSuccess: (result) => {
      setActionError(null)
      setEditOpen(false)
      setDraft('')
      setSuccessNotice(t('ent.integration.displayName.successNotice', { version: result.configurationVersion }))
      void queryClient.invalidateQueries({ queryKey: ['enterprise_integration', 'system', system.id] })
      void queryClient.invalidateQueries({ queryKey: ['enterprise_integration', 'systems'] })
    },
    onError: (err: unknown) => {
      setSuccessNotice(null)
      const kind = classifyIntegrationFailure(toApiError(err), displayNameWiredOption())
      setActionError(`${integrationFailureMessage(kind)}（${getErrorMessage(err)}）`)
    },
  })

  function beginEdit() {
    if (!wired || !canWrite || !lifecycleWritable || mutation.isPending) return
    setActionError(null)
    setSuccessNotice(null)
    setDraft('')
    setEditOpen(true)
  }

  function submitEdit() {
    if (!editOpen || mutation.isPending) return
    const validationError = validateSystemDisplayName(draft)
    if (validationError !== null) {
      setSuccessNotice(null)
      setActionError(validationError)
      return
    }
    try {
      // CAS 动作门（unknown/archived/无变化）前端先行 fail-closed
      assertDisplayNameChangeAllowed(system, draft)
    } catch (err) {
      setSuccessNotice(null)
      setActionError(err instanceof Error ? err.message : String(err))
      return
    }
    mutation.mutate({ displayName: draft, idempotencyKey: newIdempotencyKey() })
  }

  const editBlocked = !wired || !canWrite || !lifecycleWritable || mutation.isPending

  return (
    <Card data-testid="system-display-name-panel">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">{t('ent.integration.displayName.panelTitle')}</CardTitle>
        {!editOpen && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={editBlocked}
            onClick={beginEdit}
            data-testid="system-display-name-edit-button"
          >
            <Pencil className="mr-1 h-4 w-4" />
            {t('ent.integration.displayName.editAction')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {!wired && (
          <p className="text-sm text-muted-foreground" role="status" data-testid="system-display-name-unwired">
            {t('ent.integration.displayName.unwired')}
          </p>
        )}
        <p className="text-xs text-muted-foreground">{t('ent.integration.displayName.provisionalHint')}</p>
        <p className="text-xs text-muted-foreground">{t('ent.integration.displayName.aliasGuardNote')}</p>

        <div className="space-y-1 text-xs" data-testid="system-display-name-current-block">
          <p className="font-mono">
            {t('ent.integration.displayName.currentLabel')}: {system.displayName || t('ent.integration.displayName.emptyShort')}
          </p>
          <p className="font-mono" data-testid="system-display-name-version">
            {t('ent.integration.displayName.versionLabel')}: {system.configurationVersion}
          </p>
        </div>

        {editOpen && (
          <div className="space-y-2 rounded-md border p-3" data-testid="system-display-name-edit-box">
            <label className="block space-y-1 text-sm">
              <span>{t('ent.integration.displayName.inputLabel')}</span>
              <input
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                maxLength={256}
                value={draft}
                onChange={(event) => setDraft(event.currentTarget.value)}
                data-testid="system-display-name-input"
              />
            </label>
            <p className="text-xs text-muted-foreground font-mono">
              {t('ent.integration.displayName.casHint', { version: system.configurationVersion })}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                disabled={mutation.isPending}
                onClick={submitEdit}
                data-testid="system-display-name-submit"
              >
                {t('ent.integration.displayName.submitAction')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => setEditOpen(false)}
              >
                {t('ent.integration.displayName.cancelAction')}
              </Button>
            </div>
          </div>
        )}

        {actionError !== null && (
          <p className="text-sm text-destructive" role="alert" data-testid="system-display-name-error">
            {actionError}
          </p>
        )}
        {successNotice !== null && (
          <p className="text-sm text-muted-foreground" role="status" data-testid="system-display-name-success">
            {successNotice}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
