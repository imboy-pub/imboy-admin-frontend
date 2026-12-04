/** Retry-After is either delta seconds or an HTTP date, never a negative delay. */
export function parseRetryAfterMs(value: unknown, now = Date.now()): number | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) {
    const milliseconds = Number(trimmed) * 1000
    return Number.isSafeInteger(milliseconds) ? milliseconds : undefined
  }
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(trimmed)) return undefined
  const deadline = Date.parse(trimmed)
  return Number.isFinite(deadline) ? Math.max(0, deadline - now) : undefined
}

/** Keep the existing single read retry, but surface server backpressure immediately. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (error !== null && typeof error === 'object') {
    const failure = error as { httpStatus?: number; status?: number; code?: number; degraded?: boolean }
    const status = failure.httpStatus ?? failure.status ?? failure.code
    if (failure.degraded === true || status === 429 || status === 503 || failure.code === 429 || failure.code === 503) return false
  }
  return failureCount < 1
}
