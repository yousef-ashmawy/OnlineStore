import nodemailer from 'nodemailer'

// At-least-once delivery: a crash after SMTP acceptance but before commit can
// cause a duplicate email. A session advisory lock serializes the worker across
// app instances without holding an SQL transaction open during SMTP calls.
export async function deliverPendingNotifications(pool, config, transportFactory = nodemailer.createTransport) {
  if (!config) return { attempted: 0, sent: 0 }
  const client = await pool.connect()
  let locked = false, transport
  try {
    locked = (await client.query("SELECT pg_try_advisory_lock(hashtext('zanqela-notification-worker')) AS locked")).rows[0].locked
    if (!locked) return { attempted: 0, sent: 0 }
    const notices = (await client.query("SELECT * FROM notifications WHERE status='pending' AND next_attempt <= $1 ORDER BY created_at LIMIT 10", [Date.now()])).rows
    if (!notices.length) return { attempted: 0, sent: 0 }
    transport = transportFactory({ host: config.host, port: config.port, secure: config.secure, requireTLS: !config.secure, auth: { user: config.user, pass: config.pass }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 })
    let sent = 0
    for (const notice of notices) {
      try {
        await transport.sendMail({ from: config.from, to: notice.recipient, subject: notice.subject, text: notice.body })
        await client.query("UPDATE notifications SET status='sent',attempts=attempts+1 WHERE id=$1 AND status='pending'", [notice.id]); sent++
      } catch (err) {
        console.error('Order notification failed:', err.message)
        const delay = Math.min(3600000, 60000 * 2 ** Math.min(notice.attempts, 5))
        await client.query("UPDATE notifications SET attempts=attempts+1,next_attempt=$1 WHERE id=$2 AND status='pending'", [Date.now() + delay, notice.id])
      }
    }
    return { attempted: notices.length, sent }
  } finally {
    if (transport) transport.close()
    if (locked) await client.query("SELECT pg_advisory_unlock(hashtext('zanqela-notification-worker'))").catch(() => {})
    client.release()
  }
}
