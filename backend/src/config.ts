import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT ?? 4015),
  mongoUri: process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/lele-waitlist',
  corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:3015').split(',').map((o) => o.trim()),
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
};
