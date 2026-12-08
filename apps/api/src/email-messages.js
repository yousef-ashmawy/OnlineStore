const statusArabic = { pending:'قيد الانتظار', confirmed:'مؤكد', shipped:'تم الشحن', delivered:'تم التوصيل', cancelled:'ملغي', requested:'قيد المراجعة', approved:'مقبول', declined:'مرفوض' }

// Until account language preferences are persisted, send both languages.
export function orderMessage(orderId, kind, status) {
  const state = statusArabic[status] || status
  if (kind === 'return') return {
    subject: 'Zanqela return update | تحديث طلب الإرجاع',
    body: `Your return request for order ${orderId} is ${status}. Sign in to your account for details.\n\nطلب إرجاع الطلب ${orderId}: ${state}. سجّل الدخول إلى حسابك للاطلاع على التفاصيل.`
  }
  return {
    subject: 'Zanqela order update | تحديث الطلب',
    body: `Order ${orderId} is ${status}. Sign in to your account to view your order.\n\nحالة الطلب ${orderId}: ${state}. سجّل الدخول إلى حسابك للاطلاع على طلبك.`
  }
}

export function paymentMessage(orderId, status) {
  if (status === 'paid') return {
    subject: 'Zanqela payment confirmed | تأكيد الدفع',
    body: `Your online payment for order ${orderId} was confirmed. Sign in to your account to view your order.\n\nتم تأكيد الدفع الإلكتروني للطلب ${orderId}. سجّل الدخول إلى حسابك للاطلاع على طلبك.`
  }
  if (status === 'failed') return {
    subject: 'Zanqela payment unsuccessful | تعذر الدفع',
    body: `Your online payment for order ${orderId} was unsuccessful. Sign in to your account for details or contact the store.\n\nتعذر الدفع الإلكتروني للطلب ${orderId}. سجّل الدخول إلى حسابك للاطلاع على التفاصيل أو تواصل مع المتجر.`
  }
  throw new Error('Invalid payment notification status')
}

export function authMessage(purpose, url) {
  const verify = purpose === 'verify'
  return {
    subject: verify ? 'Verify your Zanqela account | تأكيد حساب زنقيلا' : 'Reset your Zanqela password | إعادة تعيين كلمة المرور',
    body: `${verify ? 'Open this link to verify your email:' : 'Open this link to reset your password:'}\n${url}\n\nThis link expires in 30 minutes. If you did not request it, ignore this email.\n\n${verify ? 'افتح الرابط لتأكيد بريدك الإلكتروني.' : 'افتح الرابط لإعادة تعيين كلمة المرور.'} تنتهي صلاحية الرابط خلال ٣٠ دقيقة. إذا لم تطلب ذلك، فتجاهل هذه الرسالة.`
  }
}
