import { Request, Response } from 'express';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import bcrypt from 'bcryptjs';
import { sendTokenCookie } from '../utils/generateToken.js';
import { AuthenticatedRequest } from '../middlewares/authMiddleware.js';
import { Session } from '../models/Session.js';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config/security.js';

const normalizeEmail = (value: string): string => value.trim().toLowerCase();
const emailLookup = (email: string) => ({
  $expr: { $eq: [{ $toLower: { $trim: { input: { $ifNull: ['$email', ''] } } } }, email] },
});

// @desc    Register user
// @route   POST /api/auth/signup
// @access  Public
export const signup = async (req: Request, res: Response): Promise<void> => {
  try {
    const { fullName, email: rawEmail, password, confirmPassword } = req.body || {};

    // 1. Basic validation
    if (typeof fullName !== 'string' || typeof rawEmail !== 'string' || typeof password !== 'string' || typeof confirmPassword !== 'string' || !fullName.trim() || !rawEmail.trim()) {
      res.status(400).json({ message: 'All fields are required' });
      return;
    }

    if (password !== confirmPassword) {
      res.status(400).json({ message: 'Passwords do not match' });
      return;
    }

    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ message: 'Password must be between 6 and 128 characters' });
      return;
    }

    const email = normalizeEmail(rawEmail);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || fullName.trim().length > 100) {
      res.status(400).json({ message: 'Please provide valid signup details' });
      return;
    }

    // 2. Check if user already exists
    const userExists = await User.findOne(emailLookup(email)).select('_id');
    if (userExists) {
      res.status(400).json({ message: `The email '${email}' is already registered` });
      return;
    }

    // 3. Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // 4. Create user in database (Spec 3.2: status 'pending', isActive false, joinDate null)
    const newUser = await User.create({
      fullName: fullName.trim(),
      email,
      password: hashedPassword,
      status: 'pending',
      isActive: false,
      joinDate: null,
    });

    // Notification delivery is non-critical to successful account registration.
    try {
      const admins = await User.find({ role: 'admin' }).select('_id');
      if (admins.length) {
        await Notification.insertMany(admins.map((admin) => ({
          userId: admin._id,
          sender: newUser._id,
          type: 'application_received',
          title: 'New Member Application',
          message: `${fullName.trim()} (${email}) has registered and is pending admin approval.`,
          link: '/dashboard/admin',
        })), { ordered: false });
      }
    } catch {
      // Do not fail signup or log submitted personal data for notification errors.
    }

    // Spec 4.2: Show message "Your account is pending admin approval" and do NOT login automatically
    res.status(201).json({
      success: true,
      message: 'Your account is pending admin approval.',
    });
  } catch (error: any) {
      if (error?.code === 11000) {
        res.status(400).json({ message: 'An account with that email is already registered' });
        return;
      }
      res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email: rawEmail, password } = req.body || {};

    if (typeof rawEmail !== 'string' || typeof password !== 'string' || !rawEmail.trim() || password.length === 0 || password.length > 128) {
      res.status(400).json({ message: 'Please provide email and password' });
      return;
    }
    const email = normalizeEmail(rawEmail);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(401).json({ message: 'Invalid credentials' });
      return;
    }

    // Find user and explicitly select password (which is excluded by default)
    const user = await User.findOne(emailLookup(email)).select('+password');
    if (!user) {
      res.status(401).json({ message: 'Invalid credentials' });
      return;
    }

    // Verify password hash
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      res.status(401).json({ message: 'Invalid credentials' });
      return;
    }

    // Spec 3.3: Pending account blocks login with 403
    if (user.status === 'pending' || !user.isActive) {
      res.status(403).json({ message: 'Your account is awaiting admin approval' });
      return;
    }

    // Spec 3.3: Suspended account blocks login with 403
    if (user.status === 'suspended') {
      res.status(403).json({ message: 'Your account has been suspended' });
      return;
    }

    // On success: Generate JWT token and save it to an httpOnly cookie
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const session = await Session.create({ userId: user._id, expiresAt });
    sendTokenCookie(user._id.toString(), session._id.toString(), res);

    res.status(200).json({
      success: true,
      user: {
        _id: user._id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        status: user.status,
        isActive: user.isActive,
        profilePicture: user.profilePicture || '',
      },
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message || 'Server Error' });
  }
};

// @desc    Logout user & clear cookie
// @route   POST /api/auth/logout
// @access  Private (Authenticated)
export const logout = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.cookies?.token;
    if (typeof token === 'string') {
      try {
        const decoded = jwt.verify(token, getJwtSecret());
        if (decoded && typeof decoded !== 'string' && typeof decoded.sid === 'string' &&
            typeof decoded.sub === 'string') {
          await Session.updateOne(
            { _id: decoded.sid, userId: decoded.sub, revokedAt: null },
            { $set: { revokedAt: new Date() } }
          );
        }
      } catch {
        // Logout remains safe and clears the cookie for malformed or expired tokens.
      }
    }

    res.clearCookie('token', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict' as const,
      path: '/',
    });

    res.status(200).json({ success: true, message: 'Logged out successfully' });
  } catch (error: any) {
    res.status(500).json({ message: error.message || 'Server Error' });
  }
};

// @desc    Get current user details
// @route   GET /api/auth/me
// @access  Private (Authenticated)
export const getMe = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(200).json({ success: true, user: null });
      return;
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      res.status(404).json({ message: 'User not found' });
      return;
    }

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message || 'Server Error' });
  }
};
