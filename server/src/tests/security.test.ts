import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config/security.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { optionalAuth, protect, AuthenticatedRequest } from '../middlewares/authMiddleware.js';
import { authRateLimit } from '../middlewares/authRateLimit.js';

const secret = 'test-only-secret-with-at-least-32-characters';
process.env.JWT_SECRET = secret;
const userId = '507f1f77bcf86cd799439011';
const sessionId = '507f1f77bcf86cd799439012';
const makeToken = (sid = sessionId) => jwt.sign({ sid, role: 'admin' }, secret, { subject: userId, expiresIn: '1h' });

const runMiddleware = async (middleware: typeof protect | typeof optionalAuth, token?: string) => {
  const req = { cookies: token ? { token } : {} } as AuthenticatedRequest;
  const state: { status?: number; body?: unknown; nextError?: unknown; called?: boolean } = {};
  const res = {
    status(code: number) { state.status = code; return this; },
    json(body: unknown) { state.body = body; return this; },
  } as any;
  await middleware(req, res, (error?: unknown) => { state.called = true; state.nextError = error; });
  return { req, state };
};

test('JWT configuration rejects missing and short secrets', () => {
  const previous = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  assert.throws(() => getJwtSecret());
  process.env.JWT_SECRET = 'too-short';
  assert.throws(() => getJwtSecret());
  process.env.JWT_SECRET = previous || secret;
  assert.equal(getJwtSecret(), secret);
});

test('session schema declares user lookup and TTL expiry indexes', () => {
  const indexes = Session.schema.indexes();
  assert.ok(indexes.some(([keys]: [Record<string, number>, any]) => keys.userId === 1));
  assert.ok(indexes.some(([keys, options]: [Record<string, number>, any]) => keys.expiresAt === 1 && options.expireAfterSeconds === 0));
});

test('protect uses current DB role and accepts only an active user with live owned session', async () => {
  const oldSession = (Session as any).findOne;
  const oldUser = (User as any).findById;
  try {
    (Session as any).findOne = () => ({ select: async () => ({ _id: sessionId }) });
    (User as any).findById = () => ({ select: async () => ({ _id: userId, role: 'member', status: 'active', isActive: true }) });
    const { req, state } = await runMiddleware(protect, makeToken());
    assert.equal(state.called, true);
    assert.equal(req.user?.role, 'member');
    assert.equal(req.sessionId, sessionId);

    (Session as any).findOne = () => ({ select: async () => null });
    assert.equal((await runMiddleware(protect, makeToken())).state.status, 401);
    (Session as any).findOne = () => ({ select: async () => ({ _id: sessionId }) });
    (User as any).findById = () => ({ select: async () => ({ _id: userId, role: 'admin', status: 'suspended', isActive: false }) });
    assert.equal((await runMiddleware(protect, makeToken())).state.status, 401);
  } finally {
    (Session as any).findOne = oldSession;
    (User as any).findById = oldUser;
  }
});

test('protect rejects legacy claims and optionalAuth leaves invalid credentials anonymous', async () => {
  const legacy = jwt.sign({ id: userId, role: 'admin' }, secret, { expiresIn: '1h' });
  assert.equal((await runMiddleware(protect, legacy)).state.status, 401);
  const optional = await runMiddleware(optionalAuth, 'malformed');
  assert.equal(optional.state.called, true);
  assert.equal(optional.req.user, undefined);
});

test('protect checks ownership, revocation and expiry in the database query and rejects missing/deactivated users', async () => {
  const oldSession=(Session as any).findOne;const oldUser=(User as any).findById;
  let filter:any;
  try {
    (Session as any).findOne=(q:any)=>{filter=q;return {select:async()=>({_id:sessionId})}};
    (User as any).findById=()=>({select:async()=>null});
    assert.equal((await runMiddleware(protect,makeToken())).state.status,401);
    assert.equal(filter.userId,userId);assert.equal(filter.revokedAt,null);assert.ok(filter.expiresAt.$gt instanceof Date);
    (User as any).findById=()=>({select:async()=>({_id:userId,role:'member',status:'active',isActive:false})});
    assert.equal((await runMiddleware(protect,makeToken())).state.status,401);
    const optional=await runMiddleware(optionalAuth,makeToken());assert.equal(optional.req.user,undefined);
  } finally {(Session as any).findOne=oldSession;(User as any).findById=oldUser;}
});

test('both middleware paths reject revoked, expired, foreign-owner and deleted-user credentials', async () => {
  const oldSession=(Session as any).findOne;const oldUser=(User as any).findById;
  let mode='valid';
  try {
    (Session as any).findOne=(q:any)=>({select:async()=>{assert.equal(q.userId,userId);if(q.revokedAt!==null||!(q.expiresAt.$gt instanceof Date))throw new Error('session constraints missing');return mode==='revoked'||mode==='expired'||mode==='foreign'||mode==='missing'?null:{_id:sessionId}}});
    (User as any).findById=()=>({select:async()=>mode==='deleted'?null:({_id:userId,role:'member',status:'active',isActive:true})});
    for(mode of ['revoked','expired','foreign','missing','deleted']) {
      assert.equal((await runMiddleware(protect,makeToken())).state.status,401,`protect rejects ${mode}`);
      const optional=await runMiddleware(optionalAuth,makeToken());assert.equal(optional.req.user,undefined,`optionalAuth rejects ${mode}`);
    }
    mode='valid';const bothProtect=await runMiddleware(protect,makeToken());const bothOptional=await runMiddleware(optionalAuth,makeToken());
    assert.equal(bothProtect.req.user?.role,'member');assert.equal(bothOptional.req.user?.role,'member');
  } finally {(Session as any).findOne=oldSession;(User as any).findById=oldUser;}
});

test('rate limits use req.ip, return 429 at configured threshold, and reset after the window', async () => {
  process.env.AUTH_LOGIN_MAX='1';process.env.AUTH_RATE_LIMIT_WINDOW_MS='25';
  const limiter=authRateLimit('login');
  const hit=async(ip:string,forwarded:string)=>{const state:any={};const req:any={ip,headers:{'x-forwarded-for':forwarded},socket:{remoteAddress:'127.0.0.1'}};const res:any={status(n:number){state.status=n;return res},json(b:any){state.body=b;return res}};let next=false;limiter(req,res,()=>{next=true});return{state,next}};
  const first=await hit('192.0.2.10','198.51.100.1');const second=await hit('192.0.2.10','203.0.113.5');
  assert.equal(first.next,true);assert.equal(second.state.status,429);
  assert.equal((await hit('192.0.2.11','198.51.100.1')).next,true);
  await new Promise(resolve=>setTimeout(resolve,35));assert.equal((await hit('192.0.2.10','203.0.113.5')).next,true);
  process.env.AUTH_SIGNUP_MAX='1';const signupLimiter=authRateLimit('signup');const signupHit=()=>{const state:any={};const req:any={ip:'192.0.2.20',socket:{}};const res:any={status(n:number){state.status=n;return res},json(b:any){state.body=b;return res}};let next=false;signupLimiter(req,res,()=>{next=true});return{state,next}};assert.equal(signupHit().next,true);assert.equal(signupHit().state.status,429);
  delete process.env.AUTH_LOGIN_MAX;delete process.env.AUTH_SIGNUP_MAX;delete process.env.AUTH_RATE_LIMIT_WINDOW_MS;
});
