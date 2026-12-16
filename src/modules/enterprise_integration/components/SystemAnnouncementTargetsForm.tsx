import { useState } from 'react'

import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import type { EntityId } from '@/types/common'

import type { AnnouncementTarget } from '../api/announcementTargetDiscovery'
import type { AnnouncementTargetSnapshot } from '../api/announcementTargetSnapshot'
import { MAX_ANNOUNCEMENT_TARGETS } from '../api/announcementTargetsPublic'

interface TargetFormProps {
  snapshot: AnnouncementTargetSnapshot
  candidates: AnnouncementTarget[]
  canWrite: boolean
  labels: {
    legend: string
    save: string
    reload: string
    conflict: string
    failed: string
  }
  // Resolve only after installing the authoritative snapshot for this scope.
  onReload: () => Promise<void>
  // A saved result requires the authoritative snapshot to be installed.
  onSave: (draft: {
    expectedVersion: number
    targets: Pick<AnnouncementTarget, 'type' | 'id'>[]
  }) => Promise<'saved' | 'conflict'>
}

function targetKey({ type, id }: Pick<AnnouncementTarget, 'type' | 'id'>): string {
  return `${type}:${id}`
}

// The host scopes both the snapshots and discovery results to one organization and system.
export function SystemAnnouncementTargetsForm({ organizationId, systemId, ...props }: TargetFormProps & {
  organizationId: EntityId
  systemId: EntityId
}) {
  return <ScopedTargetsForm key={JSON.stringify([organizationId, systemId])} {...props} />
}

function ScopedTargetsForm({
  snapshot, candidates, canWrite, labels, onReload, onSave,
}: TargetFormProps) {
  const [draft, setDraft] = useState<AnnouncementTargetSnapshot | null>(null)
  const [pending, setPending] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [failed, setFailed] = useState(false)
  const [previousCandidates, setPreviousCandidates] = useState(candidates)

  if (candidates !== previousCandidates) {
    setPreviousCandidates(candidates)
    if (draft !== null) {
      // Keep the latest observed state of selected targets when leaving their page.
      const discovered = new Map(candidates.map((target) => [targetKey(target), target]))
      setDraft({
        ...draft,
        targets: draft.targets.map((target) => discovered.get(targetKey(target)) ?? target),
      })
    }
  }


  const selected = draft?.targets ?? snapshot.targets
  const selectedKeys = new Set(selected.map(targetKey))
  const targetLimitReached = selectedKeys.size >= MAX_ANNOUNCEMENT_TARGETS
  const stale = conflict || (draft !== null && snapshot.version !== draft.version)
  const disabled = !canWrite || pending || stale
  const unavailable = new Set(snapshot.targets.filter((target) => !target.available).map(targetKey))
  const visible = [...new Map(
    [...snapshot.targets, ...selected, ...candidates].map((target) => {
      const key = targetKey(target)
      return [key, unavailable.has(key) ? { ...target, available: false } : target]
    }),
  ).values()]
  const hasUnavailableSelection = visible.some((target) =>
    !target.available && selectedKeys.has(targetKey(target)),
  )
  const changed = draft !== null && (
    selectedKeys.size !== snapshot.targets.length ||
    snapshot.targets.some((target) => !selectedKeys.has(targetKey(target)))
  )

  function toggle(target: AnnouncementTarget, checked: boolean) {
    if (disabled || (checked && (!target.available || targetLimitReached))) return
    const key = targetKey(target)
    setFailed(false)
    setDraft({
      version: draft?.version ?? snapshot.version,
      targets: checked
        ? [...selected.filter((row) => targetKey(row) !== key), target]
        : selected.filter((row) => targetKey(row) !== key),
    })
  }

  async function submit() {
    if (disabled || !changed || hasUnavailableSelection || draft === null) return
    setPending(true)
    setFailed(false)
    try {
      const result = await onSave({
        expectedVersion: draft.version,
        targets: draft.targets.map(({ type, id }) => ({ type, id })),
      })
      if (result === 'conflict') setConflict(true)
      else setDraft(null)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  async function reload() {
    if (pending) return
    setPending(true)
    setFailed(false)
    try {
      await onReload()
      setDraft(null)
      setConflict(false)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{labels.legend}</legend>
      {visible.map((target) => {
        const key = targetKey(target)
        const checked = selectedKeys.has(key)
        return (
          <label key={key} className="flex min-h-11 items-center gap-2">
            <Checkbox
              checked={checked}
              disabled={disabled || (!checked && (!target.available || targetLimitReached))}
              onCheckedChange={(value) => toggle(target, value === true)}
            />
            <span>{target.label}</span>
          </label>
        )
      })}
      {canWrite && targetLimitReached && <p>{t('ent.integration.announcementTargets.selectionLimit', { limit: MAX_ANNOUNCEMENT_TARGETS })}</p>}
      {canWrite && hasUnavailableSelection && <p>{t('ent.integration.announcementTargets.clearUnavailable')}</p>}
      {stale && <p role="alert">{labels.conflict}</p>}
      {failed && <p role="alert">{labels.failed}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={disabled || !changed || hasUnavailableSelection} onClick={() => void submit()}>
          {labels.save}
        </Button>
        {stale && (
          <Button type="button" variant="outline" disabled={pending} onClick={() => void reload()}>
            {labels.reload}
          </Button>
        )}
      </div>
    </fieldset>
  )
}
