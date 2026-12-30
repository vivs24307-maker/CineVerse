import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { db } from '../db.js';
import { config } from '../config.js';
import { clearAuthCookie, publicUser, requireAuth, setAuthCookie } from '../middleware/auth.js';
import { badRequest, conflict, unauthorized } from '../lib/errors.js';
import { assertStrongPassword, cleanString, isEmail, requireFields } from '../lib/validate.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 50,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts, please try again in a few minutes' },
});

router.post('/register', authLimiter, async (req, res) => {
  requireFields(req.body, ['name', 'email', 'password']);
  const name = cleanString(req.body.name, 60);
  const email = cleanString(req.body.email, 120).toLowerCase();
  const phone = cleanString(req.body.phone, 15);
  const { password } = req.body;

  if (!isEmail(email)) throw badRequest('Please enter a valid email');
  assertStrongPassword(password);
  if (phone && !/^[0-9+\-\s]{7,15}$/.test(phone)) throw badRequest('Please enter a valid phone number');
  if (await db.prepare('SELECT 1 FROM users WHERE lower(email) = ?').get(email)) {
    throw conflict('An account with this email already exists');
  }

  const cityId = req.body.cityId ? Number(req.body.cityId) || null : null;
  const { id } = await db
    .prepare('INSERT INTO users (name, email, phone, password_hash, city_id) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .get(name, email, phone, await bcrypt.hash(String(password), 10), cityId);
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  setAuthCookie(res, user);
  res.status(201).json({ user: publicUser(user) });
});

router.post('/login', authLimiter, async (req, res) => {
  requireFields(req.body, ['email', 'password']);
  const email = String(req.body.email).trim().toLowerCase();
  const user = await db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(email);
  if (!user || !await bcrypt.compare(String(req.body.password), user.password_hash)) {
    throw unauthorized('Incorrect email or password');
  }
  setAuthCookie(res, user);
  res.json({ user: publicUser(user) });
});

router.post('/logout', async (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req, res) => {
  res.json({ user: publicUser(req.user) });
});

export default router;
