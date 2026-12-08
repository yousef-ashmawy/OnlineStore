import { randomBytes, createHash, scrypt as scryptCallback } from 'node:crypto'
import { promisify } from 'node:util'
import nodemailer from 'nodemailer'
import { authMessage } from './email-messages.js'
const scrypt = promisify(scryptCallback)
const hashToken = token => createHash('sha256').update(token).digest('hex')
const validToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
const validPassword = password => typeof password === 'string' && password.length >= 12 && Buffer.byteLength(password) <= 256
export class AuthLinkError extends Error {}
export function mailConfig(env = process.env) {
  const { NOOR_SMTP_HOST: host, NOOR_SMTP_USER: user, NOOR_SMTP_PASSWORD: pass, NOOR_MAIL_FROM: from, NOOR_PUBLIC_URL: publicUrl } = env
  if (!host || !user || !pass || !from || !publicUrl) return null
  try { const url = new URL(publicUrl); if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return null; return { host, user, pass, from, origin: url.origin, port: Number(env.NOOR_SMTP_PORT || 587), secure: env.NOOR_SMTP_SECURE === 'true' } } catch { return null }
}
export async function issueAuthLink(pool, user, purpose, config, transportFactory = nodemailer.createTransport) {
  if (!['verify', 'reset'].includes(purpose) || !config) throw Error('Email service is not configured.')
  const token = randomBytes(32).toString('hex'), client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Serialize replacement of links for the same user and purpose.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`auth:${user.id}:${purpose}`])
    await client.query('DELETE FROM auth_tokens WHERE user_id=$1 AND purpose=$2', [user.id, purpose])
    await client.query('DELETE FROM auth_tokens WHERE expires_at <= $1', [Date.now()])
    await client.query('INSERT INTO auth_tokens (token_hash,user_id,purpose,expires_at) VALUES ($1,$2,$3,$4)', [hashToken(token), user.id, purpose, Date.now() + 30 * 60000])
    await client.query('COMMIT')
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
  const url = new URL('/auth.html', config.origin); url.hash = new URLSearchParams({ action: purpose, token }).toString()
  const transport = transportFactory({ host: config.host, port: config.port, secure: config.secure, requireTLS: !config.secure, auth: { user: config.user, pass: config.pass }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 })
  const message = authMessage(purpose, url.href)
  try { await transport.sendMail({ from: config.from, to: user.email, subject: message.subject, text: message.body }) } finally { transport.close() }
}
async function consume(pool, token, purpose, newHash) {
  if (!validToken(token)) throw new AuthLinkError('Invalid or expired link.')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const entry = (await client.query('DELETE FROM auth_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at>$3 RETURNING user_id', [hashToken(token), purpose, Date.now()])).rows[0]
    if (!entry) throw new AuthLinkError('Invalid or expired link.')
    if (purpose === 'verify') await client.query('UPDATE users SET email_verified=1 WHERE id=$1', [entry.user_id])
    else { await client.query('UPDATE users SET password_hash=$1 WHERE id=$2', [newHash, entry.user_id]); await client.query('DELETE FROM sessions WHERE user_id=$1', [entry.user_id]) }
    await client.query('DELETE FROM auth_tokens WHERE user_id=$1 AND purpose=$2', [entry.user_id, purpose])
    await client.query('COMMIT')
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
}
export const verifyEmail = (pool, token) => consume(pool, token, 'verify')
export async function resetPassword(pool, token, password) {
  if (!validToken(token) || !validPassword(password)) throw new AuthLinkError('Invalid link or password. Passwords require at least 12 characters.')
  const salt = randomBytes(16).toString('hex'), hash = (await scrypt(password, salt, 64)).toString('hex')
  return consume(pool, token, 'reset', `${salt}:${hash}`)
}
