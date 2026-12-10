import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { db } from './db.js';

export const localMailbox = process.env.LOCAL_MAILBOX === 'true' || (process.env.NODE_ENV !== 'production' && process.env.LOCAL_MAILBOX !== 'false');
export const mailReady = localMailbox || !!process.env.SMTP_HOST;
const transport = process.env.SMTP_HOST ? nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true',
  ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } } : {}),
}) : null;

const mailSubjects = {
  verify: 'Підтвердження електронної адреси',
  reset: 'Відновлення пароля',
  change: 'Зміна пароля',
};

export async function sendAccountCode(recipient, purpose, code) {
  const subject = mailSubjects[purpose] + ' — MotionGuard';
  if (localMailbox) {
    db.prepare('DELETE FROM local_mail WHERE recipient = ? AND purpose = ?').run(recipient, purpose);
    db.prepare("INSERT INTO local_mail (id, recipient, subject, link, code, purpose) VALUES (?, ?, ?, '', ?, ?)")
      .run(randomUUID(), recipient, subject, code, purpose);
    return;
  }
  if (!transport) throw new Error('Mail transport is not configured');
  await transport.sendMail({ from: process.env.SMTP_FROM || 'MotionGuard <no-reply@localhost>', to: recipient, subject,
    text: `Ваш код MotionGuard: ${code}\nВведіть його у формі на сайті. Код дійсний 15 хвилин і використовується один раз. Якщо ви не запитували код, проігноруйте цей лист.`,
  });
}
