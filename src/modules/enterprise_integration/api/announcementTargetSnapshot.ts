import type { EntityId } from '@/types/common'

import type { AnnouncementTarget } from './announcementTargetDiscovery'
import { assertNoPayloadFields, assertNoSecretFields } from './guards'

export interface AnnouncementTargetSnapshot {
  version: number
  targets: AnnouncementTarget[]
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseAnnouncementTargetId(value: unknown): EntityId | null {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value
  if (typeof id !== 'string' || !/^[1-9][0-9]{0,18}$/.test(id)) return null
  return BigInt(id) <= 9223372036854775807n ? id : null
}

export function parseAnnouncementTargetSnapshot(
  raw: unknown,
  organizationId: EntityId,
): AnnouncementTargetSnapshot {
  const context = 'admin integration system announcement targets'
  const version = record(raw) ? raw.configuration_version : undefined
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 ||
      !record(raw) || !Array.isArray(raw.targets) || !parseAnnouncementTargetId(organizationId)) {
    throw new Error(`Invalid announcement target snapshot (${context})`)
  }
  assertNoSecretFields(raw, context)
  assertNoPayloadFields(raw, context)

  const seen = new Set<string>()
  const targets = raw.targets.map((row: unknown): AnnouncementTarget => {
    if (!record(row)) throw new Error('Invalid announcement target')
    const { type, label, available } = row
    const id = parseAnnouncementTargetId(row.id)
    if ((type !== 'group' && type !== 'channel' && type !== 'organization') ||
        id === null || (type === 'organization' && id !== organizationId) ||
        typeof label !== 'string' || typeof available !== 'boolean') {
      throw new Error('Invalid announcement target')
    }
    const key = `${type}:${id}`
    if (seen.has(key)) throw new Error('Duplicate announcement target')
    seen.add(key)
    return { type, id, label, available }
  })
  return { version, targets }
}
