import axios, { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios'
import { ApiResponse, ApiError } from '@/types/api'
import { startTopLoading, finishTopLoading } from '@/components/shared/TopLoadingBar'
import { safeParseBigIntJson } from '@/lib/safeParseBigIntJson'
import { parseRetryAfterMs } from '@/lib/apiResilience'
import { useAuthStore } from '@/stores/authStore'

export const BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/adm'
export const AUTH_EXPIRED_EVENT = 'imboy:auth-expired'
export const SKIP_AUTH_EXPIRED_EVENT_FLAG = 'skipAuthExpiredEvent'

type AuthRequestConfig = InternalAxiosRequestConfig & {
  authEpoch?: number
  [SKIP_AUTH_EXPIRED_EVENT_FLAG]?: boolean
}

export function emitAuthExpired() {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return
  }
  window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT))
}

export function handleUnauthorizedStatus(status?: number) {
  if (status === 401) {
    emitAuthExpired()
    return true
  }
  return false
}

/** HTTP 状态码 → 用户友好提示 */
function httpStatusMessage(status?: number): string {
  switch (status) {
    case 403: return '您无权访问此资源'
    case 404: return '请求的资源不存在'
    case 422: return '请求数据验证失败'
    case 429: return '请求过于频繁，请稍后重试'
    case 503: return '功能暂时不可用，请稍后重试'
    default:
      if (status && status >= 500) return '服务器错误，请稍后重试'
      return '网络错误'
  }
}

export function toApiError(error: Pick<AxiosError<ApiResponse>, 'response' | 'message'>): ApiError {
  const status = error.response?.status
  const data = error.response?.data
  const businessCode = typeof data?.code === 'number' ? data.code : undefined
  const meta = data?.meta
  const degraded = meta?.degraded === true
  const overloaded = status === 429 || status === 503
  const metadataRetry = meta?.retry_after_ms
  const retryAfterMs = parseRetryAfterMs(error.response?.headers?.['retry-after']) ??
    (typeof metadataRetry === 'number' && Number.isSafeInteger(metadataRetry) && metadataRetry >= 0
      ? metadataRetry : undefined)
  return {
    code: overloaded ? status : degraded ? 503 : businessCode || status || -1,
    businessCode,
    httpStatus: status,
    retryAfterMs,
    degraded,
    meta,
    msg: overloaded ? httpStatusMessage(status)
      : degraded ? httpStatusMessage(503)
      : data?.msg || (status && status >= 200 && status < 300 ? '请求失败' : httpStatusMessage(status)) || error.message || '网络错误',
  }
}

// CSRF 防护说明:
// - 登录请求通过 csrf_token 参数保护 (见 modules/identity/api/auth.ts)
// - 登录后的写请求防护为两层: 后端 session cookie 设置 SameSite=Lax（阻止跨站表单/简单请求
//   携带 cookie）+ 后端 CORS 白名单仅允许配置的 Origin 并对 JSON 类型强制 CORS 预检（阻止
//   跨站 fetch/XHR）。X-Requested-With 是第三层纵深防御：该 header 不在 CORS 安全列表中，
//   任何跨站请求都会被迫触发预检，若来源不在后端白名单，预检会被 403 拦截。
const client: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  },
  withCredentials: true,
  // 覆盖默认 JSON 解析，防止大整数 (TSID) 精度丢失
  transformResponse: [
    (data: unknown) => {
      if (typeof data !== 'string') return data
      try {
        return safeParseBigIntJson(data)
      } catch {
        // 非 JSON 响应 (如 HTML)，原样返回
        return data
      }
    },
  ],
})

// 请求拦截器
client.interceptors.request.use(
  (config: AuthRequestConfig) => {
    startTopLoading()
    config.authEpoch = useAuthStore.getState().authEpoch
    return config
  },
  (error: AxiosError) => {
    finishTopLoading()
    return Promise.reject(error)
  }
)

// 响应拦截器
client.interceptors.response.use(
  (response) => {
    finishTopLoading()
    // Remain authoritative even when a caller customizes axios validateStatus.
    if (response.status === 429 || response.status === 503) {
      return Promise.reject(toApiError({ response, message: '' }))
    }
    // 登录页等接口会返回 HTML，不做 API 包装校验
    if (typeof response.data === 'string') {
      return response
    }

    // 流式/二进制响应（blob 等）不是 JSON 信封：直接透传给调用方
    // （如 AC15-ADM-03 授权代理附件内容流）。信封校验只对 JSON 响应生效。
    if (response.config?.responseType && response.config.responseType !== 'json') {
      return response
    }

    const data = response.data as ApiResponse

    if (data.code !== 0 || data.meta?.degraded === true) {
      return Promise.reject(toApiError({ response, message: '请求失败' }))
    }
    return response
  },
  (error: AxiosError<ApiResponse>) => {
    finishTopLoading()
    const requestConfig = error.config as AuthRequestConfig | undefined

    // 通过事件通知路由守卫处理会话失效，避免网络层直接耦合页面跳转
    if (requestConfig?.authEpoch === useAuthStore.getState().authEpoch &&
        !requestConfig[SKIP_AUTH_EXPIRED_EVENT_FLAG]) {
      handleUnauthorizedStatus(error.response?.status)
    }

    const apiError: ApiError = toApiError(error)
    return Promise.reject(apiError)
  }
)

export default client
