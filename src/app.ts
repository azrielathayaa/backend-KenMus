import { delivery } from './delivery.js';
import express, { type Request, type Response, type NextFunction, type CookieOptions, type ErrorRequestHandler } from 'express';
import type { UserRow, OrderRow } from './types.js';
import { db } from './database.js';
import { hashPassword, checkPassword, digest, token } from './security.js';
export const app = express();
app.disable('x-powered-by');
const origins = new Set((process.env.WEB_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173').split(',').map(s=>s.trim()));
app.use((req,res,next)=>{
 res.set('Cache-Control','no-store');
 if(req.headers.origin && origins.has(req.headers.origin)) {
  res.set('Access-Control-Allow-Origin',req.headers.origin);
  res.set('Vary','Origin');res.set('Access-Control-Allow-Credentials','true');
  res.set('Access-Control-Allow-Headers','Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods','GET, POST, PATCH, PUT, OPTIONS');
 }
 if(req.method==='OPTIONS'){res.sendStatus(req.headers.origin && origins.has(req.headers.origin)?204:403);return;}

 if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
  if (req.headers.origin && !origins.has(req.headers.origin)) return res.status(403).json({error:'Asal permintaan tidak diizinkan.'});
  if (!req.is('application/json')) return res.status(415).json({error:'Gunakan JSON.'});
 }
 next();
});
app.use(express.json({limit:'3mb'}));
const cookieOptions: CookieOptions={httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',path:'/'};
function readToken(req: Request){
 const auth=req.headers.authorization;
 if(auth?.startsWith('Bearer ')) return auth.slice(7);
 return req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith('umkm_session='))?.slice(13) || '';
}
function userShape(u: UserRow){return {id:u.id,name:u.name,email:u.email,role:u.role};}
function authenticate(req: Request,res: Response,next: NextFunction){
 const session=db.prepare('SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE token_hash=? AND expires_at>?').get(digest(readToken(req)),Date.now()) as unknown as UserRow | undefined;
 if(!session)return res.status(401).json({error:'Silakan masuk terlebih dahulu.'});
 req.user=session;next();
}
function admin(req: Request,res: Response,next: NextFunction){if(req.user?.role!=='admin')return res.status(403).json({error:'Khusus admin.'});next();}
function issueSession(req: Request,res: Response,user: UserRow){
 db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
 // Rotate the session presented by this client without terminating other devices.
 db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(readToken(req)));
 const raw=token();const ttl=7*24*60*60*1000;
 db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(raw),user.id,Date.now()+ttl);
 res.cookie('umkm_session',raw,{...cookieOptions,maxAge:ttl});
 return {user:userShape(user),...(req.body?.client==='mobile'?{token:raw}: {})};
}
const attempts=new Map<string, {count:number;until:number}>();
const cleanup=setInterval(()=>{for(const [key,v] of attempts)if(v.until<Date.now())attempts.delete(key);},60000);cleanup.unref();
function rateLimit(req: Request,res: Response,next: NextFunction){
 const key=req.ip || "unknown";const now=Date.now();let entry=attempts.get(key);
 if(!entry || entry.until<now){entry={count:0,until:now+15*60*1000};attempts.set(key,entry);}
 if(++entry.count>30){res.set('Retry-After','900');return res.status(429).json({error:'Terlalu banyak percobaan. Coba lagi 15 menit.'});}next();
}
function credentials(body: unknown){
 if(!body || typeof body!=="object") return null;
 const input=body as Record<string,unknown>;
 const email=typeof input.email==='string'?input.email.trim().toLowerCase():'';
 const password=input.password;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||typeof password!=='string'||password.length<8||password.length>128)return null;
 return {email,password};
}
const dummyHash=await hashPassword(token());
app.get('/api/health',(_req,res)=>res.json({ok:true}));
app.get('/api/products',(_req,res)=>res.json({products:db.prepare('SELECT * FROM products ORDER BY id').all()}));
app.post('/api/auth/register',rateLimit,async(req,res)=>{
 const c=credentials(req.body);const name=typeof req.body?.name==='string'?req.body.name.trim():'';
 if(!c||!name||name.length>60)return res.status(400).json({error:'Isi nama (maksimal 60 karakter), email valid, dan kata sandi 8–128 karakter.'});
 const hash=await hashPassword(c.password);
 try {
  const result=db.prepare('INSERT INTO users(name,email,password_hash) VALUES (?,?,?)').run(name,c.email,hash);
  res.status(201).json(issueSession(req,res,db.prepare('SELECT * FROM users WHERE id=?').get(result.lastInsertRowid) as unknown as UserRow));
 } catch(error){if(error instanceof Error && error.message.includes('UNIQUE'))return res.status(409).json({error:'Email sudah digunakan.'});throw error;}
});
app.post(['/api/auth/login','/api/auth/admin/login'],rateLimit,async(req,res)=>{
 const c=credentials(req.body);if(!c)return res.status(400).json({error:'Email atau format kata sandi tidak valid.'});
 const user=db.prepare('SELECT * FROM users WHERE email=?').get(c.email) as unknown as UserRow | undefined;
 const valid=await checkPassword(c.password,user?.password_hash||dummyHash);
 if(!user||!valid)return res.status(401).json({error:'Email atau kata sandi salah.'});
 if(req.path==='/api/auth/admin/login' && user.role!=='admin')return res.status(403).json({error:'Halaman ini khusus admin.'});
 res.json(issueSession(req,res,user));
});
app.get('/api/auth/me',authenticate,(req,res)=>res.json({user:userShape(req.user!)}));
app.post('/api/auth/logout',(req,res)=>{
 db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(readToken(req)));
 res.clearCookie('umkm_session',cookieOptions);res.json({ok:true});
});
function orderShape(raw: unknown){const o=raw as OrderRow;return {id:`KM-${String(o.id).padStart(3,'0')}`,name:o.name,productId:o.product_id,productName:o.product_name,quantity:o.quantity,unitPrice:o.unit_price,total:o.quantity*o.unit_price,pickupDate:o.pickup_date,time:o.time,status:o.status,createdAt:o.created_at};}
app.get('/api/orders',authenticate,(req,res)=>res.json({orders:db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(req.user!.id).map(orderShape)}));
app.post('/api/orders',authenticate,(req,res)=>{
 const {name,quantity,time,pickupDate,productId,requestKey}=req.body||{};
 if(typeof name!=='string'||!name.trim()||name.trim().length>60||!Number.isInteger(quantity)||quantity<1||quantity>20||!['15.00','15.30','16.00','16.30','17.00'].includes(time)||typeof pickupDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate)||typeof productId!=='string'||typeof requestKey!=='string'||!/^[-a-zA-Z0-9]{16,80}$/.test(requestKey))return res.status(400).json({error:'Data pesanan tidak valid.'});
 const product=db.prepare('SELECT * FROM products WHERE id=?').get(productId);
 if(!product)return res.status(400).json({error:'Produk tidak tersedia.'});
 const existing=db.prepare('SELECT * FROM orders WHERE user_id=? AND request_key=?').get(req.user!.id,requestKey);
 if(existing){
  if(existing.name!==name.trim()||existing.quantity!==quantity||existing.time!==time||existing.pickup_date!==pickupDate||existing.product_id!==productId)return res.status(409).json({error:'Permintaan sebelumnya berbeda. Muat ulang checkout untuk pesanan baru.'});
  return res.json({order:orderShape(existing)});
 }
 const at=new Date(`${pickupDate}T${time.replace('.',':')}:00+07:00`);
 if(!Number.isFinite(at.getTime())||at.getTime()<Date.now()||at.getTime()>Date.now()+31*86400000||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(at)!==pickupDate)return res.status(400).json({error:'Pilih waktu ambil yang belum lewat, maksimal 30 hari ke depan (WIB).'});
 const result=db.prepare('INSERT INTO orders(user_id,name,product_id,product_name,quantity,unit_price,pickup_date,time,request_key) VALUES (?,?,?,?,?,?,?,?,?)').run(req.user!.id,name.trim(),product.id,product.name,quantity,product.price,pickupDate,time,requestKey);
 res.status(201).json({order:orderShape(db.prepare('SELECT * FROM orders WHERE id=?').get(result.lastInsertRowid))});
});
app.get('/api/admin/orders',authenticate,admin,(_req,res)=>res.json({orders:db.prepare('SELECT * FROM orders ORDER BY id DESC').all().map(orderShape)}));
app.patch('/api/admin/orders/:id',authenticate,admin,(req,res)=>{
 if(typeof req.params.id!=="string" || !/^KM-\d+$/.test(req.params.id))return res.status(400).json({error:'Nomor pesanan tidak valid.'});
 const id=Number(req.params.id.slice(3));const row=db.prepare('SELECT * FROM orders WHERE id=?').get(id);
 if(!row)return res.status(404).json({error:'Pesanan tidak ditemukan.'});
 const status=req.body?.status;
 if(status!==row.status && !((row.status==='Disiapkan'&&status==='Siap diambil')||(row.status==='Siap diambil'&&status==='Selesai')))return res.status(400).json({error:'Perubahan status tidak valid.'});
 db.prepare('UPDATE orders SET status=? WHERE id=?').run(status,id);
 res.json({order:orderShape(db.prepare('SELECT * FROM orders WHERE id=?').get(id))});
});
app.use('/api',authenticate,delivery);
app.use((_req,res)=>res.status(404).json({error:'Endpoint tidak ditemukan.'}));
const handleError: ErrorRequestHandler = (error,_req,res,_next)=>{console.error(error.message);res.status(error.type==='entity.too.large'?413:error.type==='entity.parse.failed'?400:500).json({error:error.type==='entity.parse.failed'?'JSON tidak valid.':'Terjadi kesalahan server.'});};
app.use(handleError);
