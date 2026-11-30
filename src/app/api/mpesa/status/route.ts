// app/api/mpesa/status/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { createAdminServerClient } from '@/lib/supabase/admin'
import { isPayHeroConfigured, queryPayHeroTransactionStatus } from '@/lib/mpesa'

const failedProviderStatuses = new Set([
  'failed',
  'cancelled',
  'canceled',
  'cancelled_by_user',
  'canceled_by_user',
  'reversed',
  'expired',
  'declined',
  'rejected',
  'timeout',
])
const cancelledProviderStatuses = new Set([
  'cancelled',
  'canceled',
  'cancelled_by_user',
  'canceled_by_user',
])

// Poll payment status from our database
export async function GET(req: NextRequest) {
  const checkoutRequestId = req.nextUrl.searchParams.get('checkoutRequestId')
  const paymentId = req.nextUrl.searchParams.get('paymentId')

  if (!checkoutRequestId && !paymentId) {
    return NextResponse.json({ error: 'Missing checkoutRequestId or paymentId' }, { status: 400 })
  }

  const supabase = createAdminServerClient()

  const query = supabase
    .from('payments')
    .select('id, user_id, course_id, status, transaction_id, mpesa_receipt, failure_reason, amount, updated_at')

  if (checkoutRequestId) {
    query.eq('checkout_request_id', checkoutRequestId)
  } else {
    query.eq('id', paymentId)
  }

  const { data: payment, error } = await query.single()

  if (error || !payment) {
    return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
  }

  let status = payment.status
  let failureReason = payment.failure_reason

  // PayHero may process a customer cancellation before its webhook reaches us.
  // Reconcile pending records directly against PayHero while the client polls.
  if (status === 'pending' && checkoutRequestId && isPayHeroConfigured()) {
    try {
      const providerPayment = await queryPayHeroTransactionStatus(checkoutRequestId)
      const providerStatus = String(providerPayment.status || '').trim().toLowerCase()

      if (failedProviderStatuses.has(providerStatus)) {
        failureReason = String(
          providerPayment.failure_reason || providerPayment.message || providerPayment.error || providerPayment.ResultDesc || `Payment ${providerStatus}`
        )
        const isCancelled = cancelledProviderStatuses.has(providerStatus) || /cancel(l)?ed/i.test(failureReason)
        const finalStatus = isCancelled ? 'cancelled' : 'failed'

        const { data: updatedPayment } = await supabase
          .from('payments')
          .update({ status: finalStatus, failure_reason: failureReason })
          .eq('id', payment.id)
          .eq('status', 'pending')
          .select('id')
          .maybeSingle()

        if (updatedPayment) {
          await supabase
            .from('enrollments')
            .update({ payment_status: 'failed' })
            .eq('payment_id', payment.id)
        }

        status = finalStatus
      }
    } catch (providerError) {
      // Keep returning the database state if the provider status API is temporarily unavailable.
      console.error('[PAYMENT STATUS] PayHero reconciliation failed:', providerError)
    }
  }

  return NextResponse.json({
    status,
    transactionId: payment.transaction_id,
    receipt: payment.mpesa_receipt,
    amount: payment.amount,
    failureReason,
    updatedAt: payment.updated_at,
  })
}
