import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { AxiosError } from 'axios'
import client, { AUTH_EXPIRED_EVENT, handleUnauthorizedStatus, toApiError } from './client'
import { useAuthStore } from '@/stores/authStore'
import { QueryClient } from '@tanstack/react-query'
import { parseRetryAfterMs, shouldRetryQuery } from '@/lib/apiResilience'

describe('client unauthorized handling', () => {
  const originalWindow = (globalThis as { window?: unknown }).window
  const originalCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent

  beforeEach(() => {
    if (typeof CustomEvent === 'undefined') {
      class PolyfillCustomEvent<T = unknown> extends Event {
        detail: T
        constructor(type: string, init?: CustomEventInit<T>) {
          super(type)
          this.detail = init?.detail as T
        }
      }
      ;(globalThis as { CustomEvent?: unknown }).CustomEvent = PolyfillCustomEvent
    }
  })

  afterEach(() => {
    ;(globalThis as { window?: unknown }).window = originalWindow
    ;(globalThis as { CustomEvent?: unknown }).CustomEvent = originalCustomEvent
  })

  it('emits auth-expired event on 401', () => {
    const dispatched: string[] = []
    ;(globalThis as { window?: unknown }).window = {
      dispatchEvent: (event: Event) => {
        dispatched.push(event.type)
        return true
      },
    }

    const handled = handleUnauthorizedStatus(401)

    expect(handled).toBeTrue()
    expect(dispatched).toContain(AUTH_EXPIRED_EVENT)
  })

  it('returns false for non-401 status', () => {
    ;(globalThis as { window?: unknown }).window = {
      dispatchEvent: () => true,
    }
    expect(handleUnauthorizedStatus(500)).toBeFalse()
    expect(handleUnauthorizedStatus(undefined)).toBeFalse()
  })

  it('broadcasts a 401 only for the session that started the request', async () => {
    const dispatched: string[] = []
    ;(globalThis as { window?: unknown }).window = {
      dispatchEvent: (event: Event) => {
        dispatched.push(event.type)
        return true
      },
    }
    const baseEpoch = useAuthStore.getState().authEpoch
    try {
      const started = Promise.withResolvers<void>()
      const finish = Promise.withResolvers<void>()
      const pending = client.get('/current', {
        adapter: async (config) => {
          started.resolve()
          await finish.promise
          throw new AxiosError('Unauthorized', undefined, config, undefined, {
            data: {}, status: 401, statusText: 'Unauthorized', headers: {}, config,
          })
        },
      })
      const result = pending.catch((error: unknown) => error)
      await started.promise
      useAuthStore.setState({ authEpoch: baseEpoch + 1 })
      finish.resolve()
      expect(await result).toMatchObject({ code: 401 })
      expect(dispatched).not.toContain(AUTH_EXPIRED_EVENT)

      await expect(client.get('/current', {
        adapter: async (config) => {
          throw new AxiosError('Unauthorized', undefined, config, undefined, {
            data: {}, status: 401, statusText: 'Unauthorized', headers: {}, config,
          })
        },
      })).rejects.toMatchObject({ code: 401 })
      expect(dispatched).toContain(AUTH_EXPIRED_EVENT)
    } finally {
      useAuthStore.setState({ authEpoch: baseEpoch })
    }
  })
})

describe('toApiError', () => {
  for (const status of [429, 503]) {
    for (const code of [0, 1, 401]) {
      it(`preserves HTTP ${status}, envelope ${code} and Retry-After independently`, () => {
        const error = toApiError({
          response: { status, data: { code, msg: 'raw_internal_reason' }, headers: { 'retry-after': '5' } } as never,
          message: 'network',
        })
        expect(error.code).toBe(status)
        expect(error.businessCode).toBe(code)
        expect(error.httpStatus).toBe(status)
        expect(error.retryAfterMs).toBe(5000)
        expect(error.msg).toBe(status === 429 ? '请求过于频繁，请稍后重试' : '功能暂时不可用，请稍后重试')
      })
    }
  }

  it('prefers backend code and msg when present', () => {
    const apiError = toApiError({
      response: {
        status: 400,
        data: {
          code: 1234,
          msg: 'bad request',
        },
      } as never,
      message: 'network',
    })
    expect(apiError.code).toBe(1234)
    expect(apiError.msg).toBe('bad request')
  })

  it('falls back to http status or generic message', () => {
    const apiError = toApiError({
      response: {
        status: 502,
        data: {} as never,
      } as never,
      message: '',
    })
    expect(apiError.code).toBe(502)
    expect(apiError.msg).toBe('服务器错误，请稍后重试')
  })
})

describe('resilience response contract', () => {
  it('keeps normal empty payloads successful', async () => {
    const response = await client.get('/synthetic', {
      adapter: async (config) => ({ config, status: 200, statusText: 'OK', headers: {},
        data: { code: 0, msg: 'success', payload: { list: [], total: 0 } } }),
    })
    expect(response.data.payload).toEqual({ list: [], total: 0 })
  })

  it('rejects degraded empty data with metadata and a friendly message', async () => {
    const meta = { degraded: true, feature: 'channel_discovery', reason: 'circuit_open', source: 'empty', retry_after_ms: 8000 }
    await expect(client.get('/synthetic', {
      adapter: async (config) => ({ config, status: 200, statusText: 'OK', headers: {},
        data: { code: 0, msg: 'success', payload: { list: [], total: 0 }, meta } }),
    })).rejects.toMatchObject({ code: 503, businessCode: 0, httpStatus: 200, degraded: true, retryAfterMs: 8000,
      meta, msg: '功能暂时不可用，请稍后重试' })
  })

  for (const status of [429, 503]) {
    it(`rejects HTTP ${status} even when validateStatus accepts the response`, async () => {
      await expect(client.get('/synthetic', {
        validateStatus: () => true,
        adapter: async (config) => ({ config, status, statusText: 'Unavailable', headers: { 'retry-after': '3' },
          data: { code: 0, msg: 'success', payload: {} } }),
      })).rejects.toMatchObject({ code: status, businessCode: 0, httpStatus: status, retryAfterMs: 3000 })
    })
  }

  it('parses Retry-After seconds and dates but rejects malformed delays', () => {
    const now = Date.UTC(2026, 11, 4, 12)
    expect(parseRetryAfterMs(' 7 ', now)).toBe(7000)
    expect(parseRetryAfterMs('0', now)).toBe(0)
    expect(parseRetryAfterMs('Fri, 04 Dec 2026 12:00:03 GMT', now)).toBe(3000)
    expect(parseRetryAfterMs('Fri, 04 Dec 2026 11:59:59 GMT', now)).toBe(0)
    for (const invalid of [undefined, null, '', '-1', '1.5', 'garbage', '99999999999999999999']) {
      expect(parseRetryAfterMs(invalid, now)).toBeUndefined()
    }
  })

  for (const failure of [
    { httpStatus: 429, code: 1 }, { httpStatus: 503, code: 1 },
    { httpStatus: 200, degraded: true }, { status: 429, code: 1 }, { status: 503, code: 0 },
    { httpStatus: 200, code: 429 },
  ]) {
    it(`does not automatically retry backpressure ${JSON.stringify(failure)}`, async () => {
      const queries = new QueryClient({ defaultOptions: { queries: { retry: shouldRetryQuery, retryDelay: 0 } } })
      let calls = 0
      try {
        await expect(queries.fetchQuery({ queryKey: ['synthetic'], queryFn: async () => { calls++; throw failure } })).rejects.toEqual(failure)
        expect(calls).toBe(1)
      } finally {
        queries.clear()
      }
    })
  }

  it('keeps one bounded retry for other transient read errors', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: shouldRetryQuery, retryDelay: 0 } } })
    let calls = 0
    try {
      await expect(queries.fetchQuery({ queryKey: ['synthetic'], queryFn: async () => {
        calls++
        if (calls === 1) throw { httpStatus: 502 }
        return 'recovered'
      } })).resolves.toBe('recovered')
      expect(calls).toBe(2)
    } finally {
      queries.clear()
    }
  })
})
