const arabicErrors = {
  'Only pending demo orders can be simulated.': 'يمكن محاكاة توصيل الطلبات التجريبية المعلقة فقط.',
  'Only Egypt cash-on-delivery demo orders can be simulated.': 'يمكن محاكاة توصيل الطلبات التجريبية المصرية بالدفع عند الاستلام فقط.',
  'Orders with shipment details cannot be simulated.': 'لا يمكن محاكاة توصيل طلب يتضمن تفاصيل شحنة.',
  'Courier orders cannot be simulated.': 'لا يمكن محاكاة توصيل طلب مسجل لدى شركة شحن.'
}

export function demoDeliveryError(message, language) {
  if (language === 'ar') return arabicErrors[message] || 'تعذرت محاكاة التوصيل. حدّث الطلب وحاول مرة أخرى.'
  return typeof message === 'string' && message.trim() ? message : 'Could not simulate delivery. Refresh the order and try again.'
}

export function canSimulateDemoDelivery(order) {
  return !!order && order.status === 'pending' && order.paymentMethod === 'cash_on_delivery' && !!order.quote && !order.shipment && !order.sellerShipments?.length
}
