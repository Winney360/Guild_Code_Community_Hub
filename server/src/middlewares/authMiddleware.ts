import { Request, Response, NextFunction } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Session } from '../models/Session.js';
import { getJwtSecret } from '../config/security.js';

export interface AuthenticatedRequest extends Request {
  user?: { id: string; role: string };
  sessionId?: string;
}

interface AuthClaims extends JwtPayload {
  sub: string;
  sid: string;
}

const tokenFromRequest = (req: AuthenticatedRequest): string | undefined =>
  typeof req.cookies?.token === 'string' ? req.cookies.token : undefined;

const resolveAuthentication = async (token: string): Promise<{ id: string; role: string; sessionId: string } | null> => {
  let decoded: AuthClaims;
  try {
    const value = jwt.verify(token, getJwtSecret());
    if (!value || typeof value === 'string') return null;
    decoded = value as AuthClaims;
  } catch {
    return null;
  }

  if (typeof decoded.sub !== 'string' || !mongoose.isValidObjectId(decoded.sub) ||
      typeof decoded.sid !== 'string' || !mongoose.isValidObjectId(decoded.sid)) return null;

  const now = new Date();
  const [session, user] = await Promise.all([
    Session.findOne({ _id: decoded.sid, userId: decoded.sub, revokedAt: null, expiresAt: { $gt: now } }).select('_id userId'),
    User.findById(decoded.sub).select('_id role status isActive'),
  ]);

  if (!session || !user || user.status !== 'active' || !user.isActive) return null;
  return { id: user._id.toString(), role: user.role, sessionId: session._id.toString() };
};

export const protect = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  const token = tokenFromRequest(req);
  if (!token) {
    res.status(401).json({ message: 'Not authorized, token missing' });
    return;
  }
  try {
    const auth = await resolveAuthentication(token);
    if (!auth) {
      res.status(401).json({ message: 'Not authorized, token verification failed' });
      return;
    }
    req.user = { id: auth.id, role: auth.role };
    req.sessionId = auth.sessionId;
    next();
  } catch (error) {
    next(error);
  }
};

// Invalid optional credentials remain anonymous, matching existing public-route behavior.
export const optionalAuth = async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
  const token = tokenFromRequest(req);
  if (!token) {
    next();
    return;
  }
  try {
    const auth = await resolveAuthentication(token);
    if (auth) {
      req.user = { id: auth.id, role: auth.role };
      req.sessionId = auth.sessionId;
    }
    next();
  } catch (error) {
    next(error);
  }
};

export const authorize = (...roles: string[]) => (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user || !roles.includes(req.user.role)) {
    res.status(403).json({ message: 'Not authorized to access this route' });
    return;
  }
  next();
};
