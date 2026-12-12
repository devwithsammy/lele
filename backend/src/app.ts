import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import { config } from './config';
import { Signup } from './signup.model';

const signupBody = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  // Honeypot: hidden in the form, so only bots fill it in
  website: z.string().optional(),
});

export const app = express();

app.set('trust proxy', config.trustProxy);
app.use(helmet());
app.use(cors({ origin: config.corsOrigins }));
app.use(express.json({ limit: '2kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again later.' },
});

app.post('/api/waitlist', limiter, async (req, res) => {
  const parsed = signupBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: 'Please enter a valid email address.' });
    return;
  }

  const { email, website } = parsed.data;
  if (!website) {
    // Upsert so repeat signups succeed without revealing who is already listed
    try {
      await Signup.updateOne({ email }, { $setOnInsert: { email } }, { upsert: true });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }

  res.status(201).json({ message: "You're on the list!" });
});

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  const status = typeof error.status === 'number' && error.status < 500 ? error.status : 500;
  if (status === 500) console.error(error);
  res.status(status).json({ message: status === 500 ? 'Something went wrong.' : 'Invalid request.' });
};
app.use(errorHandler);
