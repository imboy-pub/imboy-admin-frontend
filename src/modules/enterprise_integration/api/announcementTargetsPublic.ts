import client from '@/services/api/client'
import { requireApiPayload } from '@/services/api/responseAdapter'
import type { ApiResponse } from '@/types/api'
import type { EntityId } from '@/types/common'

import type { AnnouncementTarget } from './announcementTargetDiscovery'
import {
  parseAnnouncementTargetId,
  parseAnnouncementTargetSnapshot,
  type AnnouncementTargetSnapshot,
} from './announcementTargetSnapshot'
import { ENDPOINTS } from './contracts'
import { assertWriteAllowed, classifyIntegrationFailure } from './pureFunctions'
import { type MutateOptions } from './public'

export const MAX_ANNOUNCEMENT_TARGETS = 200

export interface TargetScope {
  systemId: EntityId
  organizationId: EntityId
}

interface TargetChanges {
  expectedVersion: number
  targets: Pick<AnnouncementTarget, 'type' | 'id'>[]
}

export function announcementTargetsEndpoint({ systemId, organizationId }: TargetScope): string {
  if (!parseAnnouncementTargetId(systemId) || !parseAnnouncementTargetId(organizationId)) {
    throw new Error('Invalid announcement target scope')
  }
  return `${ENDPOINTS.systemDetail(systemId)}/organizations/${organizationId}/announcement-targets`
}

export async function getAnnouncementTargets(scope: TargetScope): Promise<AnnouncementTargetSnapshot> {
  const path = announcementTargetsEndpoint(scope)
  const response = await client.get<ApiResponse<unknown>>(path)
  return parseAnnouncementTargetSnapshot(requireApiPayload(response.data, path), scope.organizationId)
}

export async function updateAnnouncementTargets(
  scope: TargetScope,
  changes: TargetChanges,
  options: MutateOptions,
): Promise<{ outcome: 'saved'; snapshot: AnnouncementTargetSnapshot } | { outcome: 'conflict' }> {
  assertWriteAllowed(options.permissions, 'change_integration_announcement_targets')
  const path = announcementTargetsEndpoint(scope)
  if (!Number.isSafeInteger(changes.expectedVersion) || changes.expectedVersion < 1) {
    throw new Error('Invalid announcement target configuration version')
  }
  if (changes.targets.length > MAX_ANNOUNCEMENT_TARGETS) {
    throw new Error('Too many announcement targets')
  }
  const targets = changes.targets.map(({ type, id }) => {
    if (!parseAnnouncementTargetId(id) ||
        (type !== 'group' && type !== 'channel' && type !== 'organization') ||
        (type === 'organization' && id !== scope.organizationId)) {
      throw new Error('Invalid announcement target')
    }
    return { type, id }
  })
  const key = options.idempotencyKey?.trim()
  try {
    const response = await client.post<ApiResponse<unknown>>(
      path,
      { expected_version: changes.expectedVersion, targets },
      { headers: key ? { 'Idempotency-Key': key } : {} },
    )
    return {
      outcome: 'saved',
      snapshot: parseAnnouncementTargetSnapshot(requireApiPayload(response.data, path), scope.organizationId),
    }
  } catch (error) {
    if (classifyIntegrationFailure(error) === 'versionConflict') return { outcome: 'conflict' }
    throw error
  }
}
