import { Router } from 'express';
import { signup, login, logout, getMe } from '../controllers/authController.js';
import { optionalAuth } from '../middlewares/authMiddleware.js';
import { authRateLimit } from '../middlewares/authRateLimit.js';

const router = Router();

router.post('/signup', authRateLimit('signup'), signup);
router.post('/login', authRateLimit('login'), login);
router.post('/logout', logout);
router.get('/me', optionalAuth, getMe);

export default router;
