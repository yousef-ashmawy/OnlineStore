// Only loaded by the isolated authentication integration test.
import { appendFileSync } from 'node:fs'
import nodemailer from 'nodemailer'
nodemailer.createTransport = () => ({
  async sendMail(message) { appendFileSync(process.env.TEST_MAIL_FILE, JSON.stringify(message) + '\n'); return { accepted: [message.to] } },
  close() {}
})
