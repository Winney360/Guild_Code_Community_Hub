import { Request, Response, NextFunction } from 'express';

interface WindowEntry { count: number; resetAt: number }
const entries = new Map<string, WindowEntry>();

const configuredPositiveInt = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
};

export const authRateLimit = (scope: 'login' | 'signup') => {
  const max = configuredPositiveInt(`AUTH_${scope.toUpperCase()}_MAX`, scope === 'login' ? 10 : 5);
  const windowMs = configuredPositiveInt('AUTH_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000);

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${scope}:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    let entry = entries.get(key);
    if (!entry || entry.resetAt <= now) entry = { count: 0, resetAt: now + windowMs };
    entry.count += 1;
    entries.set(key, entry);

    if (entries.size > 10000) {
      for (const [entryKey, value] of entries) if (value.resetAt <= now) entries.delete(entryKey);
    }
    if (entry.count > max) {
      res.status(429).json({ message: 'Too many authentication attempts. Please try again later.' });
      return;
    }
    next();
  };
};
