import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { DEFAULT_PAGE_SIZE } from '@/lib/pagination'
import type { EntityId } from '@/types/common'

import { discoverAnnouncementTargets, type AnnouncementTarget } from '../api/announcementTargetDiscovery'
import { getAnnouncementTargets, updateAnnouncementTargets } from '../api/announcementTargetsPublic'
import { WRITE_PERMISSION } from '../api/contracts'
import { newIdempotencyKey } from '../api/public'
import { SystemAnnouncementTargetsForm } from './SystemAnnouncementTargetsForm'

interface Props {
  systemId: EntityId
  organizationId: EntityId
  organizationLabel: string
  canWrite: boolean
}

type SearchPage = { type: AnnouncementTarget['type']; page: number }

export function SystemAnnouncementTargetsEditor({
  systemId, organizationId, organizationLabel, canWrite,
}: Props) {
  const scope = { systemId, organizationId }
  const key = ['enterprise_integration', 'announcementTargets', systemId, organizationId]
  const queryClient = useQueryClient()
  const [search, setSearch] = useState<SearchPage>({ type: 'group', page: 1 })
  const snapshot = useQuery({ queryKey: key, queryFn: () => getAnnouncementTargets(scope), retry: false })
  const discovery = useQuery({
    queryKey: [...key, 'candidates', search.type, search.page],
    queryFn: () => search.type === 'organization'
      ? Promise.resolve(null)
      : discoverAnnouncementTargets(scope, search.type, { page: search.page, size: DEFAULT_PAGE_SIZE }),
    enabled: canWrite && snapshot.data !== undefined && search.type !== 'organization',
    retry: false,
  })
  const candidates: AnnouncementTarget[] = !canWrite ? [] : search.type === 'organization'
    ? [{ type: 'organization', id: organizationId, label: organizationLabel, available: true }]
    : discovery.data?.items ?? []

  if (snapshot.isPending) return <p role="status">{t('ent.integration.announcementTargets.loading')}</p>
  if (!snapshot.data) {
    return <div role="alert">
      <p>{t('ent.integration.announcementTargets.loadFailed')}</p>
      <Button type="button" onClick={() => void snapshot.refetch()}>{t('ent.integration.announcementTargets.retry')}</Button>
    </div>
  }

  return <div className="space-y-3">
    {canWrite && (
      <div className="flex flex-wrap gap-2">
        {([
          ['group', t('ent.integration.announcementTargets.group')], ['channel', t('ent.integration.announcementTargets.channel')], ['organization', t('ent.integration.announcementTargets.organization')],
        ] as const).map(([type, label]) => (
          <Button
            key={type}
            type="button"
            variant="outline"
            aria-pressed={search.type === type}
            onClick={() => setSearch({ type, page: 1 })}
          >
            {label}
          </Button>
        ))}
      </div>
    )}
    {canWrite && discovery.isError && search.type !== 'organization' && (
      <div role="alert">
        <p>{t('ent.integration.announcementTargets.candidatesFailed')}</p>
        <Button type="button" onClick={() => void discovery.refetch()}>{t('ent.integration.announcementTargets.retry')}</Button>
      </div>
    )}
    <SystemAnnouncementTargetsForm
      {...scope}
      snapshot={snapshot.data}
      candidates={candidates}
      canWrite={canWrite}
      labels={{
        legend: t('ent.integration.announcementTargets.legend'),
        save: t('ent.integration.announcementTargets.save'),
        reload: t('ent.integration.announcementTargets.reload'),
        conflict: t('ent.integration.announcementTargets.conflict'),
        failed: t('ent.integration.announcementTargets.failed'),
      }}
      onReload={async () => { await snapshot.refetch({ throwOnError: true }) }}
      onSave={async (changes) => {
        const result = await updateAnnouncementTargets(scope, changes, {
          permissions: canWrite ? [WRITE_PERMISSION] : [],
          idempotencyKey: newIdempotencyKey(),
        })
        if (result.outcome === 'conflict') return 'conflict'
        await queryClient.cancelQueries({ queryKey: key, exact: true })
        queryClient.setQueryData(key, result.snapshot)
        void queryClient.invalidateQueries({ queryKey: ['enterprise_integration', 'system', systemId] })
        return 'saved'
      }}
    />
    {canWrite && search.type !== 'organization' && (search.page > 1 || (discovery.data?.total_pages ?? 0) > 1) && (
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={search.page <= 1}
          onClick={() => setSearch({ ...search, page: search.page - 1 })}>{t('ent.integration.announcementTargets.previous')}</Button>
        <Button type="button" variant="outline" disabled={search.page >= (discovery.data?.total_pages ?? 0)}
          onClick={() => setSearch({ ...search, page: search.page + 1 })}>{t('ent.integration.announcementTargets.next')}</Button>
      </div>
    )}
  </div>
}
