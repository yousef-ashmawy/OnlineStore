const stages = [
  { id: 'pending', en: 'Placed', ar: 'تم الطلب' },
  { id: 'confirmed', en: 'Confirmed', ar: 'تم التأكيد' },
  { id: 'shipped', en: 'Shipped', ar: 'تم الشحن' },
  { id: 'delivered', en: 'Delivered', ar: 'تم التوصيل' }
]

export function orderProgress(status, language = 'en') {
  const current = stages.findIndex(stage => stage.id === status)
  if (current === -1) return []

  return stages.map((stage, index) => {
    let state = 'upcoming'
    if (index < current) state = 'complete'
    if (index === current) state = 'current'
    return { id: stage.id, label: language === 'ar' ? stage.ar : stage.en, state }
  })
}
