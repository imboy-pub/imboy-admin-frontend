import client from '@/services/api/client'
import { requireApiPayload } from '@/services/api/responseAdapter'
import type { ApiResponse, PaginatedResponse } from '@/types/api'
import type { EntityId } from '@/types/common'

import { parseAnnouncementTargetId } from './announcementTargetSnapshot'
import { announcementTargetsEndpoint, type TargetScope } from './announcementTargetsPublic'
import { assertNoPayloadFields, assertNoSecretFields } from './guards'

export interface AnnouncementTarget {
  type: 'group' | 'channel' | 'organization'
  id: EntityId
  label: string
  available: boolean
}

export async function discoverAnnouncementTargets(
  scope: TargetScope,
  type: 'group' | 'channel',
  options: { page: number; size: number },
): Promise<PaginatedResponse<AnnouncementTarget>> {
  const path = announcementTargetsEndpoint(scope)
  const { page, size } = options
  if (!Number.isInteger(page) || page < 1 || page > 100000 ||
      !Number.isInteger(size) || size < 1 || size > 100) {
    throw new Error('Invalid announcement target page')
  }
  const response = await client.get<ApiResponse<PaginatedResponse<AnnouncementTarget>>>(path, {
    params: { candidate_type: type, page, size },
  })
  const payload = requireApiPayload(response.data, path)
  assertNoSecretFields(payload, path)
  assertNoPayloadFields(payload, path)
  const { items, total, total_pages } = payload
  if (!Array.isArray(items) || payload.page !== page || payload.size !== size ||
      !Number.isSafeInteger(total) || total < 0 || total_pages !== Math.ceil(total / size)) {
    throw new Error('Invalid announcement target page')
  }
  return {
    page, size, total, total_pages,
    items: items.map((row) => {
      const id = parseAnnouncementTargetId(row?.id)
      if (id === null || row.type !== type || typeof row.label !== 'string' || row.available !== true) {
        throw new Error('Invalid announcement target candidate')
      }
      return { type, id, label: row.label, available: true }
    }),
  }
}
