import { arabicMessages } from '@noor/catalog'
import './store-theme.js'
import './auth.css'
import './cairo.css'
const ar = localStorage.getItem('zanqela-language') === 'ar'
const t = (en, arabic) => ar ? arabic : en
const translate = value => ar ? arabicMessages[value] || value : value
document.documentElement.lang = ar ? 'ar' : 'en'
document.documentElement.dir = ar ? 'rtl' : 'ltr'
document.title = t('Account help · Zanqela', 'مساعدة الحساب · زنقيلا')
document.querySelector('.auth-kicker').textContent = t('YOUR ZANQELA ACCOUNT', 'حسابك في زنقيلا')
document.querySelector('.auth-return a').textContent = t('Return to store', 'العودة إلى المتجر')
document.querySelector('.auth-logo').setAttribute('aria-label', t('Zanqela home', 'الرئيسية'))
const params = new URLSearchParams(location.hash.slice(1)); const action = params.get('action'); const token = params.get('token'); history.replaceState(null, '', location.pathname)
document.querySelector('h1').textContent = action === 'verify' && token ? t('Verify your email', 'تأكيد البريد الإلكتروني') : action === 'reset' && token ? t('Choose a new password', 'اختر كلمة مرور جديدة') : t('Forgot your password?', 'نسيت كلمة المرور؟')
const form = document.querySelector('#form'), message = document.querySelector('#message')
function showMessage(text, isError = false) { message.textContent = text; message.setAttribute('role', isError ? 'alert' : 'status'); message.classList.toggle('auth-error', isError) }
async function post(path, body) { const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const data = await response.json(); if (!response.ok) throw Error(data.error || 'Request failed'); return data }
function input(labelText, type, autocomplete) { const label = document.createElement('label'); label.textContent = labelText; const field = document.createElement('input'); field.type = type; field.autocomplete = autocomplete; field.required = true; if (type === 'password') field.minLength = 12; label.append(field); form.append(label); return field }
function button(text) { const b = document.createElement('button'); b.textContent = text; form.append(b); return b }
if (action === 'verify' && token) { showMessage(t('Verifying your email…', 'جارٍ تأكيد البريد الإلكتروني…')); post('/api/auth/verify', { token }).then(result => { showMessage(translate(result.message)) }).catch(err => { showMessage(translate(err.message), true) }) }
else if (action === 'reset' && token) { const password = input(t('New password (at least 12 characters)', 'كلمة المرور الجديدة (١٢ حرفاً على الأقل)'), 'password', 'new-password'); const b = button(t('Change password', 'تغيير كلمة المرور')); form.onsubmit = async e => { e.preventDefault(); b.disabled = true; try { const result = await post('/api/auth/password/reset', { token, password: password.value }); showMessage(translate(result.message)); form.remove() } catch (err) { showMessage(translate(err.message), true); b.disabled = false } } }
else { showMessage(t('Enter your account email to request a password reset.', 'أدخل بريد حسابك الإلكتروني لطلب إعادة تعيين كلمة المرور.')); const email = input(t('Email', 'البريد الإلكتروني'), 'email', 'email'); const b = button(t('Send reset link', 'إرسال رابط إعادة التعيين')); form.onsubmit = async e => { e.preventDefault(); b.disabled = true; try { const result = await post('/api/auth/password/request', { email: email.value }); showMessage(translate(result.message)); form.remove() } catch (err) { showMessage(translate(err.message), true); b.disabled = false } } }
