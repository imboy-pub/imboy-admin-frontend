import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate, Navigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2, Eye, EyeOff } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAuthStore } from '@/stores/authStore'
import { coerceEntityId } from '@/lib/entityId'
import { getCaptchaUrl, getLoginPage, loginPayload } from '@/modules/identity/api'
import { clearRbacUnavailable } from '@/services/api/rbac'
import { encryptLoginPassword } from '@/lib/passwordCrypto'
import { useSetupGuard } from '@/hooks/useSetupGuard'
import { LoadingState } from '@/components/shared'
import { BrandLegalLinks } from '@/components/shared/BrandLegalLinks'
import { useBrandStore } from '@/stores/brandStore'
import { adminTitle } from '@/lib/brandRuntime'

const loginSchema = z.object({
  account: z.string().min(1, '请输入账号'),
  password: z.string().min(1, '请输入密码'),
  captcha: z.string().min(4, '验证码为4-5位').max(5, '验证码为4-5位'),
})

type LoginForm = z.infer<typeof loginSchema>

const ROUTE_ALIASES: Record<string, string> = {
  '/api/adm': '/dashboard',
  '/api/adm/': '/dashboard',
  '/api/adm/index': '/dashboard',
  '/api/adm/welcome': '/dashboard',
  '/api/adm/current': '/dashboard',
  '/api/adm/user/list': '/users',
  '/api/adm/group/list': '/groups',
  '/api/adm/channel/list': '/channels',
  '/api/adm/report/list': '/reports',
  '/api/adm/moment/report/list': '/reports',
  '/api/adm/feedback/index': '/feedback',
  '/api/adm/msg/list': '/messages',
  '/api/adm/logout_application/list': '/logout-applications',
  '/api/adm/log/list': '/logs',
}

const KNOWN_FRONTEND_ROUTES = new Set([
  '/dashboard',
  '/users',
  '/groups',
  '/channels',
  '/reports',
  '/feedback',
  '/messages',
  '/logout-applications',
  '/settings',
  '/settings/versions',
  '/settings/ddl',
  '/admins',
  '/roles',
  '/logs',
])

function normalizeNextRoute(rawNext?: string): string {
  if (!rawNext || typeof rawNext !== 'string') return '/dashboard'
  const trimmed = rawNext.trim()
  if (!trimmed) return '/dashboard'

  let path = trimmed
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname
    } catch {
      return '/dashboard'
    }
  }

  if (!path.startsWith('/')) {
    path = `/${path}`
  }

  const queryIndex = path.indexOf('?')
  if (queryIndex >= 0) {
    path = path.slice(0, queryIndex)
  }
  const hashIndex = path.indexOf('#')
  if (hashIndex >= 0) {
    path = path.slice(0, hashIndex)
  }
  if (path.length > 1 && path.endsWith('/')) {
    path = path.slice(0, -1)
  }

  if (ROUTE_ALIASES[path]) {
    return ROUTE_ALIASES[path]
  }

  if (path.startsWith('/api/adm/passport')) {
    return '/dashboard'
  }

  if (path.startsWith('/api/adm/')) {
    const directPath = path.replace('/api/adm', '') || '/dashboard'
    if (KNOWN_FRONTEND_ROUTES.has(directPath)) {
      return directPath
    }
    return '/dashboard'
  }

  if (KNOWN_FRONTEND_ROUTES.has(path)) {
    return path
  }

  return '/dashboard'
}

export function LoginPage() {
  const [loading, setLoading] = useState(false)
  const loginRequest = useRef<AbortController | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [captchaUrl, setCaptchaUrl] = useState(() => getCaptchaUrl())
  // 标题默认跟随白标品牌配置（store 异步加载后自动更新）；
  // 后端 login page 端点若返回专属 system_name 则优先生效（override）。
  const brand = useBrandStore((state) => state.brand)
  const [systemNameOverride, setSystemNameOverride] = useState<string | null>(null)
  const systemName = systemNameOverride ?? adminTitle(brand)
  const [csrfToken, setCsrfToken] = useState('')
  const [publicKey, setPublicKey] = useState('')
  const [initError, setInitError] = useState(false)
  const navigate = useNavigate()
  const { isAuthenticated, setAdmin } = useAuthStore()
  const setupGuard = useSetupGuard()

  const {
    register,
    handleSubmit,
    formState: { errors },
    setValue,
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
  })

  const refreshCaptcha = useCallback(() => {
    setCaptchaUrl(getCaptchaUrl())
    setValue('captcha', '')
  }, [setValue])

  // 初始化获取 csrf_token、public_key 和验证码（失败时设错误态并提示）；
  // 不在函数入口同步 setState（effect 首次调用时初始错误态本就是 false，重试入口在 onClick 中自行清除）
  const initLoginPage = useCallback(async () => {
    try {
      const pageData = await getLoginPage()
      setCsrfToken(pageData.csrf_token)
      setPublicKey(pageData.public_key)
      if (pageData.system_name) {
        setSystemNameOverride(pageData.system_name)
      }
      refreshCaptcha()
    } catch (error) {
      if (import.meta.env.DEV) console.error('初始化登录页面失败:', error)
      setInitError(true)
      toast.error('页面初始化失败，请刷新重试')
    }
  }, [refreshCaptcha])

  useEffect(() => {
    // 经微任务调用：初始化内的 setState 发生在回调中，而非 effect 体内同步执行
    queueMicrotask(() => { void initLoginPage() })
  }, [initLoginPage])

  useEffect(() => () => loginRequest.current?.abort(), [])

  const onSubmit = async (data: LoginForm) => {
    if (loginRequest.current) return
    const controller = new AbortController()
    loginRequest.current = controller
    setLoading(true)
    const authEpoch = useAuthStore.getState().authEpoch
    const isCurrent = () => !controller.signal.aborted && useAuthStore.getState().authEpoch === authEpoch
    try {
      const encryptedPwd = await encryptLoginPassword(data.password, publicKey)
      if (!isCurrent()) return
      if (!encryptedPwd) {
        toast.error('登录信息初始化失败，请刷新页面后重试')
        refreshCaptcha()
        return
      }

      const loginData = await loginPayload({
        account: data.account,
        pwd: encryptedPwd,
        captcha: data.captcha,
        csrf_token: csrfToken,
      }, controller.signal)
      if (!isCurrent()) return
      setAdmin({
        id: loginData.id,
        account: loginData.account,
        nickname: loginData.nickname,
        avatar: loginData.avatar,
        role_id: coerceEntityId(loginData.role_id),
        login_count: 0,
        last_login_ip: '',
        last_login_at: '',
        status: 1,
        created_at: '',
      })
      clearRbacUnavailable()
      toast.success('登录成功')
      navigate(normalizeNextRoute(loginData.next))
    } catch (error: unknown) {
      if (!isCurrent()) return
      const err = error as { msg?: string }
      toast.error(err.msg || '登录失败')
      refreshCaptcha()
    } finally {
      loginRequest.current = null
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />
  }

  // P0-5: 系统未初始化时强制跳转首启向导
  if (setupGuard.loading) {
    return <LoadingState message="检查系统初始化状态..." />
  }
  if (setupGuard.needSetup) {
    return <Navigate to="/setup" replace />
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">{systemName}</CardTitle>
          <CardDescription>请输入您的账号和密码登录</CardDescription>
        </CardHeader>
        <CardContent>
          {/* 在事件回调内组装提交处理器：onSubmit 读取 ref 只发生在事件触发时，而非渲染期 */}
          <form
            onSubmit={(event) => {
              void handleSubmit(onSubmit)(event)
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="account">账号</Label>
              <Input
                id="account"
                placeholder="请输入账号"
                {...register('account')}
                disabled={loading}
              />
              {errors.account && (
                <p className="text-sm text-destructive">{errors.account.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">密码</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="请输入密码"
                  {...register('password')}
                  disabled={loading}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-1 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && (
                <p className="text-sm text-destructive">{errors.password.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="captcha">验证码</Label>
              <div className="flex gap-2">
                <Input
                  id="captcha"
                  placeholder="请输入验证码"
                  maxLength={5}
                  {...register('captcha')}
                  disabled={loading}
                  className="flex-1"
                />
                {captchaUrl ? (
                  <button
                    type="button"
                    onClick={refreshCaptcha}
                    className="flex min-h-11 items-center justify-center rounded border"
                    aria-label="点击刷新验证码"
                    title="点击刷新"
                  >
                    <img src={captchaUrl} alt="验证码" className="h-10 w-24 rounded" />
                  </button>
                ) : (
                  initError && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setInitError(false)
                        void initLoginPage()
                      }}
                    >
                      重试
                    </Button>
                  )
                )}
              </div>
              {errors.captcha && (
                <p className="text-sm text-destructive">{errors.captcha.message}</p>
              )}
            </div>

            <Button type="submit" className="w-full" disabled={loading || !publicKey}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              登录
            </Button>
          </form>
        </CardContent>

        {/* 白标接线点④：部署方配置了隐私/客服链接才渲染 */}
        {(brand.privacyUrl !== '' || brand.supportUrl !== '') && (
          <div className="px-6 pb-4">
            <BrandLegalLinks />
          </div>
        )}
      </Card>
    </div>
  )
}
