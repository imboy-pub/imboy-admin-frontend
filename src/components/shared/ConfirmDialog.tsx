import { useRef } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Loader2 } from 'lucide-react'

interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (_open: boolean) => void
  title: string
  description?: string
  confirmText?: string
  cancelText?: string
  onConfirm: () => void | Promise<void>
  variant?: 'default' | 'destructive'
  loading?: boolean
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmText = '确认',
  cancelText = '取消',
  onConfirm,
  variant = 'default',
  loading = false,
}: ConfirmDialogProps) {
  // ADM-04 in-flight 重复提交守卫：`loading` prop 由父组件异步传播，
  // 首次点击到重渲染之间存在窗口，连续点击会触发多次 onConfirm。
  // 组件内部用 ref 同步互斥，保证一次确认流程只触发一次 mutation。
  const confirmInFlightRef = useRef(false)

  const handleConfirm = async () => {
    if (confirmInFlightRef.current) return
    confirmInFlightRef.current = true
    try {
      await onConfirm()
      onOpenChange(false)
    } finally {
      confirmInFlightRef.current = false
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className={description ? undefined : 'sr-only'}>
            {description ?? `确定要执行“${title}”吗？`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>{cancelText}</AlertDialogCancel>
          {/* 不用 asChild+Button：AlertDialogAction 会先注入 buttonVariants() 默认变体
              类名，Slot 合并后排在 Button 自身 cva 变体类之后，twMerge 冲突消解保留
              后者，destructive 类被 bg-primary 剥除（破坏性视觉从未生效）。
              直接传 variant 类名，其内部 cn(buttonVariants(), className) 里
              className 在后、必定胜出。 */}
          <AlertDialogAction
            className={cn(buttonVariants({ variant }))}
            onClick={handleConfirm}
            disabled={loading}
          >
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {confirmText}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
