// This action must never appear without an explicit capability from the API.
export function canSimulateDemoDelivery(enabled, order) {
  return enabled === true && !!order?.quote && order.status === 'pending' &&
    order.paymentMethod === 'cash_on_delivery' && !order.shipment && !order.sellerShipments?.length
}

export function canSimulateDemoReturnApproval(enabled, order) {
  return enabled === true && order?.demoDeliverySimulated === true && !!order.quote &&
    order.status === 'delivered' && order.paymentMethod === 'cash_on_delivery' &&
    !order.shipment && order.returnRequest?.status === 'requested'
}
