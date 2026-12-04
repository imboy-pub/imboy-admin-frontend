// API 响应类型
interface ApiResponseMeta {
  degraded?: boolean
  feature?: string
  reason?: string
  source?: string
  retry_after_ms?: number
}

export interface ApiResponse<T = unknown> {
  code: number
  msg: string
  payload?: T
  sv_ts?: number
  meta?: ApiResponseMeta
}

export interface PaginatedResponse<T> {
  items: T[]
  page: number
  size: number
  total: number
  total_pages: number
}

export interface ApiError {
  code: number
  msg: string
  businessCode?: number
  httpStatus?: number
  retryAfterMs?: number
  degraded?: boolean
  meta?: ApiResponseMeta
}
