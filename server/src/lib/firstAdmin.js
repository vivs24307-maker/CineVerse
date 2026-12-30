import bcrypt from 'bcryptjs';
import { assertStrongPassword, isEmail } from './validate.js';

/**
 * Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD. Production has no demo logins and free hosting has no
 * shell, so this is how the owner gets in. It never changes an existing account: the password can be changed in the
 * app afterwards, and somebody who signed up with that address earlier must not be handed admin rights.
 */
export async function ensureFirstAdmin(db, { email, password }, logger = console) {
  if (!email && !password) return false;
  if (!isEmail(email)) throw new Error('ADMIN_EMAIL is not a valid email address');
  const existing = await db.prepare('SELECT role FROM users WHERE lower(email) = lower(?)').get(email);
  if (existing) {
    if (existing.role !== 'admin') logger.warn('ADMIN_EMAIL already belongs to a normal account, so no admin was created. Use another address.');
    return false;
  }
  assertStrongPassword(password, 'ADMIN_PASSWORD');
  await db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', ?, ?, 'admin')").run(email.toLowerCase(), await bcrypt.hash(password, 10));
  logger.log('Created the first admin account from ADMIN_EMAIL');
  return true;
}
