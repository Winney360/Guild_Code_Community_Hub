import jwt from 'jsonwebtoken';
import { Response } from 'express';
import { getJwtSecret } from '../config/security.js';

export const sendTokenCookie = (userId: string, sessionId: string, res: Response) => {
  const token = jwt.sign(
    { sid: sessionId },
    getJwtSecret(),
    { subject: userId, expiresIn: '1d' }
  );

  const cookieOptions = {
    expires: new Date(Date.now() + 24 * 60 * 60 * 1000), // 1 day
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/',
  };

  res.cookie('token', token, cookieOptions);
};
