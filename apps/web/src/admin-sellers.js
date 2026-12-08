import { sellerBostaLocationPanel } from './admin-seller-bosta.js'

// Site administrators may link an existing account and change seller status.
export async function showAdminSellers({ request, container, error, isCurrent, notice = '' }) {
  error.textContent = ''
  container.replaceChildren()
  const loading = document.createElement('p'); loading.setAttribute('role', 'status'); loading.textContent = 'Loading sellers…'; container.append(loading)
  try {
    const result = await request('/api/admin/sellers')
    if (!isCurrent()) return
    if (!Array.isArray(result?.sellers)) throw Error('Seller list is unavailable.')
    container.replaceChildren()
    const title = document.createElement('h2'); title.textContent = 'Sellers'
    const intro = document.createElement('p'); intro.textContent = 'Link an existing registered account to approve a seller. Sellers manage only their own catalog.'
    const portal = document.createElement('a'); portal.href = '/seller.html'; portal.textContent = 'Open seller portal'
    container.append(title, intro, portal)
    if (notice) { const status = document.createElement('p'); status.className = 'seller-notice'; status.setAttribute('role', 'status'); status.textContent = notice; container.append(status) }
    const form = document.createElement('form'); form.className = 'seller-admin-form'
    const heading = document.createElement('h3'); heading.textContent = 'Approve seller'; form.append(heading)
    const emailLabel = document.createElement('label'); emailLabel.textContent = 'Registered account email'; const email = document.createElement('input'); email.name = 'email'; email.type = 'email'; email.required = true; email.autocomplete = 'off'; emailLabel.append(email)
    const nameLabel = document.createElement('label'); nameLabel.textContent = 'Seller display name'; const name = document.createElement('input'); name.name = 'name'; name.required = true; name.maxLength = 120; nameLabel.append(name)
    const submit = document.createElement('button'); submit.textContent = 'Approve and link'; form.append(emailLabel, nameLabel, submit)
    form.onsubmit = async event => { event.preventDefault(); submit.disabled = true; error.textContent = ''; try { await request('/api/admin/sellers', { method: 'POST', body: JSON.stringify({ email: email.value.trim(), name: name.value.trim() }) }); if (isCurrent()) await showAdminSellers({ request, container, error, isCurrent, notice: 'Seller approved and linked.' }) } catch (err) { if (isCurrent()) { error.textContent = err.message; submit.disabled = false } } }
    container.append(form)
    if (!result.sellers.length) { const empty = document.createElement('p'); empty.textContent = 'No sellers have been linked yet.'; container.append(empty) }
    for (const seller of result.sellers) {
      const article = document.createElement('article'); article.className = 'seller-admin-card'
      const nameHeading = document.createElement('h3'); nameHeading.textContent = seller.name
      const details = document.createElement('p'); details.textContent = seller.email
      const state = document.createElement('p'); state.textContent = seller.status === 'active' ? 'Status: Active' : seller.status === 'suspended' ? 'Status: Suspended' : 'Status: Unknown'
      article.append(nameHeading, details, state)
      if (seller.status === 'active' || seller.status === 'suspended') { const button = document.createElement('button'); button.type = 'button'; button.textContent = seller.status === 'active' ? 'Suspend seller' : 'Activate seller'; button.onclick = async () => { button.disabled = true; error.textContent = ''; try { await request('/api/admin/sellers/' + encodeURIComponent(seller.id), { method: 'PATCH', body: JSON.stringify({ status: seller.status === 'active' ? 'suspended' : 'active' }) }); if (isCurrent()) await showAdminSellers({ request, container, error, isCurrent, notice: 'Seller status updated.' }) } catch (err) { if (isCurrent()) { error.textContent = err.message; button.disabled = false } } }; article.append(button) }
      article.append(sellerBostaLocationPanel({ sellerId: seller.id, request, isCurrent }))
      container.append(article)
    }
  } catch (err) { if (isCurrent()) { container.replaceChildren(); error.textContent = err.message || 'Seller list is unavailable.' } }
}
