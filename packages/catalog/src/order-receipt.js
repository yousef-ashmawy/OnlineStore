import { formatEgyptPrice } from './egypt-price.js'

const paymentLabels = {
  cash_on_delivery: ['Cash on delivery', 'الدفع عند الاستلام'],
  paymob: ['Online payment', 'الدفع الإلكتروني']
}

const paymentNotes = {
  cancelled: ['This order was cancelled. See your orders for details.', 'تم إلغاء هذا الطلب. راجع طلباتك للاطلاع على التفاصيل.'],
  cash_on_delivery: ['Pay when your order arrives. Follow its progress in Your orders.', 'ادفع عند استلام الطلب وتابع حالته من طلباتك.'],
  delivered: ['Your order was delivered. See your orders for details.', 'تم توصيل طلبك. راجع طلباتك للاطلاع على التفاصيل.'],
  paid: ['Your online payment is confirmed.', 'تم تأكيد الدفع الإلكتروني.'],
  failed: ['Your online payment failed. See your orders for next steps.', 'فشل الدفع الإلكتروني. راجع طلباتك لمعرفة الخطوات التالية.'],
  retry: ['Your online payment failed. You can try it again.', 'فشل الدفع الإلكتروني. يمكنك المحاولة مرة أخرى.'],
  needs_review: ['Your payment is under review. Check your orders for updates.', 'دفعتك قيد المراجعة. راجع طلباتك للاطلاع على المستجدات.'],
  continue: ['Complete online payment to move your order forward.', 'أكمل الدفع الإلكتروني لمتابعة طلبك.'],
  pending: ['Your online payment is awaiting confirmation. Check your orders for updates.', 'الدفع الإلكتروني بانتظار التأكيد. راجع طلباتك للاطلاع على المستجدات.'],
  default: ['See your orders for the latest updates.', 'راجع طلباتك للاطلاع على آخر المستجدات.']
}

export function orderReceipt(order, latestOrder, language = 'en') {
  const { id, currency, quote, paymentMethod } = order
  const current = latestOrder?.id === id ? latestOrder : order
  const localized = pair => pair[language === 'ar' ? 1 : 0]
  const totalPiasters = quote?.totalPiasters
  const canContinuePayment = paymentMethod === 'paymob' && current.status === 'pending'
    && (current.paymentStatus === 'not_started' || (current.paymentStatus === 'ready' && current.paymentCanResume !== false) || (current.paymentStatus === 'failed' && current.paymentCanResume === true))

  let note = paymentNotes.default
  if (current.status === 'cancelled') note = paymentNotes.cancelled
  else if (paymentMethod === 'cash_on_delivery') note = current.status === 'delivered' ? paymentNotes.delivered : paymentNotes.cash_on_delivery
  else if (paymentMethod === 'paymob') {
    const state = current.paymentStatus
    note = canContinuePayment ? paymentNotes.continue : paymentNotes.pending
    if (['paid', 'failed', 'needs_review'].includes(state)) note = state === 'failed' && canContinuePayment ? paymentNotes.retry : paymentNotes[state]
  }

  return {
    reference: id,
    total: currency === 'EGP' && Number.isSafeInteger(totalPiasters) && totalPiasters >= 0
      ? formatEgyptPrice(totalPiasters / 100, language)
      : null,
    paymentLabel: Object.hasOwn(paymentLabels, paymentMethod) ? localized(paymentLabels[paymentMethod]) + (paymentMethod === 'paymob' && ['test', 'simulation'].includes(current.paymentMode ?? order.paymentMode) ? localized([' (test)', ' (تجريبي)']) : '') : null,
    paymentNote: localized(note),
    canContinuePayment
  }
}
