import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { signup, login, logout } from '../controllers/authController.js';
import { User } from '../models/User.js';
import { Session } from '../models/Session.js';
import { Notification } from '../models/Notification.js';

process.env.JWT_SECRET = 'controller-tests-secret-with-at-least-32-chars';
const uid = '507f1f77bcf86cd799439011';
const sid = '507f1f77bcf86cd799439012';
const response = () => { const state: any = {}; const res: any = { status(n: number) { state.status=n; return res; }, json(v: unknown) { state.body=v; return res; }, cookie(name: string, value: string, options: unknown) { state.cookie={name,value,options}; return res; }, clearCookie(name: string, options: unknown) { state.cleared={name,options}; return res; } }; return {res,state}; };
const request = (body: unknown, cookies?: Record<string,string>) => ({body,cookies} as any);
const original = { findOne:(User as any).findOne, find:(User as any).find, create:(User as any).create, sessionCreate:(Session as any).create, updateOne:(Session as any).updateOne, insertMany:(Notification as any).insertMany };
const restore = () => { (User as any).findOne=original.findOne;(User as any).find=original.find;(User as any).create=original.create;(Session as any).create=original.sessionCreate;(Session as any).updateOne=original.updateOne;(Notification as any).insertMany=original.insertMany; };

test('registration normalizes email, delivers one bulk notification to admin recipients, rejects duplicate and concurrent duplicate', async () => {
  const users = new Map<string, any>(); const inserted: any[] = []; const sent: any[] = [];
  (User as any).findOne = (query: any) => ({ select: async () => [...users.values()].find(u => u.email === query.$expr.$eq[1]) || null });
  (User as any).create = async (data: any) => { if(users.has(data.email)) {const e:any=new Error('duplicate');e.code=11000;throw e;} const user={...data,_id:uid};users.set(data.email,user);return user; };
  (User as any).find = (filter: any) => ({ select: async () => { assert.deepEqual(filter,{role:'admin'});return [{_id:'admin-1'},{_id:'admin-2'}]; } });
  (Notification as any).insertMany = async (docs: any[]) => { inserted.push(docs); };
  try {
    const run = async (email:string) => {const {res,state}=response();await signup(request({fullName:'Member',email,password:'secret123',confirmPassword:'secret123'}),res);return state;};
    assert.equal((await run('  MEMBER@EXAMPLE.COM ')).status,201);
    assert.equal(users.has('member@example.com'),true);
    assert.equal(inserted.length,1);assert.deepEqual(inserted[0].map((n:any)=>n.userId),['admin-1','admin-2']);
    assert.equal((await run('MEMBER@example.com')).status,400);
    users.clear(); inserted.length=0;
    const concurrent=await Promise.all([run('race@example.com'),run(' RACE@example.com ')]);
    assert.deepEqual(concurrent.map(x=>x.status).sort(),[201,400]);
  } finally { restore(); }
});

test('notification failure does not fail registration and missing/malformed signup fields are rejected', async () => {
  (User as any).findOne=()=>({select:async()=>null});(User as any).create=async(data:any)=>({...data,_id:uid});(User as any).find=()=>({select:async()=>[{_id:'admin'}]});(Notification as any).insertMany=async()=>{throw new Error('notification unavailable')};
  try {const bad=response();await signup(request({fullName:'X',email:7,password:'secret123',confirmPassword:'secret123'}),bad.res);assert.equal(bad.state.status,400);const good=response();await signup(request({fullName:'X',email:'x@example.org',password:'secret123',confirmPassword:'secret123'}),good.res);assert.equal(good.state.status,201);}finally{restore();}
});

test('login creates a session and cookie; incorrect and malformed credentials fail', async () => {
  const hash=await bcrypt.hash('secret123',4);let created:any;
  (User as any).findOne=()=>({select:async()=>({_id:uid,fullName:'Member',email:'member@example.com',password:hash,role:'member',status:'active',isActive:true})});
  (Session as any).create=async(data:any)=>{created={...data,_id:sid};return created;};
  try {const ok=response();await login(request({email:' MEMBER@example.com ',password:'secret123'}),ok.res);assert.equal(ok.state.status,200);assert.equal(created.userId,uid);const token=ok.state.cookie.value;const claims:any=jwt.verify(token,process.env.JWT_SECRET!);assert.equal(claims.sub,uid);assert.equal(claims.sid,sid);const bad=response();await login(request({email:'member@example.com',password:'wrong'}),bad.res);assert.equal(bad.state.status,401);const malformed=response();await login(request({email:{},password:1}),malformed.res);assert.equal(malformed.state.status,400);}finally{restore();}
});

test('logout revokes only the token session, preserving other device sessions; expired and legacy JWTs do not revoke', async () => {
  const updates:any[]=[];(Session as any).updateOne=async(...args:any[])=>{updates.push(args);};
  try {const token=jwt.sign({sid},process.env.JWT_SECRET!,{subject:uid,expiresIn:'1h'});const out=response();await logout(request({}, {token}),out.res);assert.equal(out.state.status,200);assert.equal(updates.length,1);assert.deepEqual(updates[0][0],{_id:sid,userId:uid,revokedAt:null});assert.ok(out.state.cleared);
    const legacy=jwt.sign({id:uid,role:'admin'},process.env.JWT_SECRET!,{expiresIn:'1h'});await logout(request({}, {token:legacy}),response().res);assert.equal(updates.length,1);
    const expired=jwt.sign({sid},process.env.JWT_SECRET!,{subject:uid,expiresIn:-1});await logout(request({}, {token:expired}),response().res);assert.equal(updates.length,1);
  } finally {restore();}
});
