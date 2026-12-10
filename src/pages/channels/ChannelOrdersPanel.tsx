import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LegacyColumnDef, getCoreRowModel, useLegacyTable } from '@tanstack/react-table/legacy'
import { Loader2, Receipt, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DataTable, DataTablePagination, ErrorState, StatusBadge } from '@/components/shared'
import {
  CHANNEL_ORDER_STATUS_MAP,
  isRefundableChannelOrderStatus,
  listChannelOrders,
  refundChannelOrder,
  type ChannelOrder,
} from '@/modules/channels/api'
import type { EntityId } from '@/types/common'
import { formatOptionalDate } from '@/lib/utils'
import { getErrorMessage } from '@/lib/errorUtils'
import { useListQueryState } from '@/hooks/useListQueryState'
import { useAdminPermission } from '@/hooks/useAdminPermission'

/** 状态徽标文案：逐值取自 CHANNEL_ORDER_STATUS_MAP（权威 0-5）。 */
const ORDER_STATUS_LABELS: Record<number, string> = Object.fromEntries(
  Object.entries(CHANNEL_ORDER_STATUS_MAP).map(([status, def]) => [Number(status), def.label])
)

const ORDER_STATUS_VARIANTS: Record<number, 'success' | 'warning' | 'error' | 'info' | 'secondary'> = {
  0: 'secondary',
  1: 'success',
  2: 'info',
  3: 'secondary',
  4: 'secondary',
  5: 'warning',
}

interface ChannelOrdersPanelProps {
  channelId: EntityId
}

/**
 * 频道订单列表块（频道详情页「订单」Tab 内容）：
 * 分页消费 GET /channel/:id/orders；对 paid(1)/refunding(5) 行在持有
 * channel_order_refund 权限时提供退款操作（原因必填，对齐后端 400 校验）。
 */
export function ChannelOrdersPanel({ channelId }: ChannelOrdersPanelProps) {
  const queryClient = useQueryClient()
  const { allowed: canRefund } = useAdminPermission({ permission: 'channel_order_refund' })
  const { state: params, setState: setParams } = useListQueryState<{ page: number; size: number }>({
    page: 1,
    size: 10,
  })
  const [refundTarget, setRefundTarget] = useState<ChannelOrder | null>(null)
  const [refundReason, setRefundReason] = useState('')

  const queryKey = ['channel-orders', channelId, params] as const

  const { data, isLoading, error, refetch, dataUpdatedAt } = useQuery({
    queryKey,
    queryFn: () => listChannelOrders(channelId, params),
    enabled: channelId.length > 0,
  })

  const refundMutation = useMutation({
    mutationFn: ({ orderNo, reason }: { orderNo: string; reason: string }) =>
      refundChannelOrder(orderNo, reason),
    onSuccess: (_result, variables) => {
      toast.success(`订单 ${variables.orderNo} 退款已受理`)
      queryClient.invalidateQueries({ queryKey: ['channel-orders', channelId] })
      closeRefundDialog()
    },
    onError: (err: unknown) => {
      // 展示后端错误文案（如「订单状态不允许退款」）
      toast.error(`退款失败: ${getErrorMessage(err)}`)
    },
  })

  function closeRefundDialog() {
    setRefundTarget(null)
    setRefundReason('')
  }

  const columns: LegacyColumnDef<ChannelOrder>[] = [
    {
      accessorKey: 'order_no',
      header: '订单号',
      cell: ({ row }) => <span className="font-mono text-xs">{row.original.order_no}</span>,
    },
    {
      accessorKey: 'user_id',
      header: '用户',
      cell: ({ row }) => (
        <div className="text-sm">
          <div className="font-mono">{row.original.user_id}</div>
          <div className="text-muted-foreground">
            {row.original.user?.nickname || row.original.user?.account || '-'}
          </div>
        </div>
      ),
    },
    {
      accessorKey: 'amount',
      header: '金额',
      cell: ({ row }) => (
        <span className="text-sm font-medium">
          ¥{row.original.amount}
          <span className="ml-1 text-xs text-muted-foreground">{row.original.currency}</span>
        </span>
      ),
    },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.status}
          labels={ORDER_STATUS_LABELS}
          variants={ORDER_STATUS_VARIANTS}
        />
      ),
    },
    {
      accessorKey: 'created_at',
      header: '时间',
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">
          {formatOptionalDate(row.original.created_at)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '操作',
      cell: ({ row }) => {
        if (!canRefund || !isRefundableChannelOrderStatus(row.original.status)) {
          return null
        }
        return (
          <Button
            variant="ghost"
            size="icon"
            title="退款"
            onClick={() => {
              setRefundReason('')
              setRefundTarget(row.original)
            }}
          >
            <RotateCcw className="h-4 w-4 text-destructive" />
          </Button>
        )
      },
    },
  ]

  const orders = data?.items ?? []

  const table = useLegacyTable({
    data: orders,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Receipt className="h-5 w-5" />
          频道订单
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <ErrorState message="加载频道订单失败" onRetry={() => refetch()} />
        ) : (
          <>
            <DataTable table={table} loading={isLoading} emptyMessage="暂无订单" />
            {data && (
              <DataTablePagination
                page={data.page}
                pageSize={data.size}
                total={data.total}
                onPageChange={(page) => setParams({ page })}
                onPageSizeChange={(size) => setParams({ page: 1, size })}
                dataUpdatedAt={dataUpdatedAt}
                onRefresh={() => refetch()}
              />
            )}
          </>
        )}
      </CardContent>

      <Dialog
        open={refundTarget !== null}
        onOpenChange={(open) => {
          if (!open) closeRefundDialog()
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>退款确认</DialogTitle>
            <DialogDescription>
              将对订单 <span className="font-mono">{refundTarget?.order_no}</span> 发起退款（金额
              ¥{refundTarget?.amount} {refundTarget?.currency}）。退款原因必填，操作会记入审计日志。
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={refundReason}
            /* 文本域逐键更新走 onInput（与 onChange 同为 React 官方受控输入 API，
               本仓 bun+jsdom+React19 测试环境 onChange 不派发、onInput 正常，
               证据见 /tmp/retro-l5-test-green-try2.log 与 L5-STATE.md） */
            onInput={(e) => setRefundReason(e.currentTarget.value)}
            placeholder="请输入退款原因"
            rows={3}
          />
          <DialogFooter>
            <Button variant="outline" onClick={closeRefundDialog} disabled={refundMutation.isPending}>
              取消
            </Button>
            <Button
              onClick={() => {
                const reason = refundReason.trim()
                if (!reason || !refundTarget) return
                refundMutation.mutate({ orderNo: refundTarget.order_no, reason })
              }}
              disabled={refundMutation.isPending || refundReason.trim().length === 0}
            >
              {refundMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              确认退款
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
