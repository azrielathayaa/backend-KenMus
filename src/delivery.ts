import { Router } from 'express';
import { db } from './database.js';

// Additive migration: existing accounts, sessions, products and pickup orders stay intact.
db.exec(`
CREATE TABLE IF NOT EXISTS delivery_orders (
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 request_key TEXT NOT NULL, request_json TEXT NOT NULL,
 recipient TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL,
 product_id TEXT NOT NULL REFERENCES products(id), product_name TEXT NOT NULL,
 quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 20), unit_price INTEGER NOT NULL,
 payment_method TEXT NOT NULL CHECK(payment_method IN ('transfer','cod')),
 payment_status TEXT NOT NULL DEFAULT 'unpaid', status TEXT NOT NULL DEFAULT 'awaiting_quote',
 distance_km REAL, shipping INTEGER, quote_json TEXT, quote_version INTEGER NOT NULL DEFAULT 0,
 courier TEXT, tracking TEXT, cod_supported INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,request_key));
CREATE TABLE IF NOT EXISTS payment_proofs (
 order_id INTEGER PRIMARY KEY REFERENCES delivery_orders(id), mime TEXT NOT NULL, bytes BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS shipping_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), base INTEGER NOT NULL, per_km INTEGER NOT NULL,
 service INTEGER NOT NULL, discount_type TEXT NOT NULL, discount_value INTEGER NOT NULL);
INSERT OR IGNORE INTO shipping_settings VALUES(1,5000,2000,1000,'fixed',0);
CREATE TABLE IF NOT EXISTS payment_settings (id INTEGER PRIMARY KEY CHECK(id=1),bank TEXT NOT NULL,account TEXT NOT NULL,holder TEXT NOT NULL);
INSERT OR IGNORE INTO payment_settings VALUES(1,'','','');
CREATE INDEX IF NOT EXISTS delivery_owner ON delivery_orders(user_id);
`);
export const delivery = Router();
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
const money = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= 10000000;
function shape(row: NonNullable<ReturnType<ReturnType<typeof db.prepare>['get']>>) {
 const {request_json, request_key, ...o}=row;
 return {...o, subtotal:Number(o.quantity)*Number(o.unit_price), total:o.shipping===null?null:Number(o.quantity)*Number(o.unit_price)+Number(o.shipping)};
}
delivery.use((req,res,next)=>{
 if(req.path.startsWith('/admin/') && req.user!.role!=='admin') {res.status(403).json({error:'Khusus admin.'});return;}
 if(!req.path.startsWith('/admin/') && req.user!.role!=='customer') {res.status(403).json({error:'Khusus pelanggan.'});return;}
 next();
});
function paymentSettings() {
 const s=db.prepare('SELECT bank,account,holder FROM payment_settings WHERE id=1').get()!;
 return {...s,configured:!!(s.bank&&s.account&&s.holder)};
}
delivery.get('/payment-settings',(_req,res)=>res.json(paymentSettings()));
delivery.get('/admin/payment-settings',(_req,res)=>res.json(paymentSettings()));
delivery.put('/admin/payment-settings',(req,res)=>{
 const b=req.body||{};
 if(!text(b.bank,80)||!text(b.holder,120)||typeof b.account!=='string'||!/^\d{5,40}$/.test(b.account)) {res.status(400).json({error:'Isi nama bank, nomor rekening 5–40 angka, dan pemilik rekening.'});return;}
 db.prepare('UPDATE payment_settings SET bank=?,account=?,holder=? WHERE id=1').run(b.bank.trim(),b.account,b.holder.trim());res.json(paymentSettings());
});
delivery.get('/delivery-orders',(req,res)=>res.json({orders:db.prepare('SELECT * FROM delivery_orders WHERE user_id=? ORDER BY id DESC').all(req.user!.id).map(shape)}));
delivery.get('/admin/delivery-orders',(_req,res)=>res.json({orders:db.prepare('SELECT * FROM delivery_orders ORDER BY id DESC').all().map(shape)}));
delivery.post('/delivery-orders',(req,res)=>{
 const b=req.body||{};
 if(!text(b.recipient,60)||!text(b.address,500)||typeof b.phone!=='string'||!/^\+?[0-9]{8,15}$/.test(b.phone)||!text(b.productId,80)||!Number.isInteger(b.quantity)||b.quantity<1||b.quantity>20||!['transfer','cod'].includes(b.paymentMethod)||typeof b.requestKey!=='string'||!/^[-a-zA-Z0-9]{16,80}$/.test(b.requestKey)) {res.status(400).json({error:'Data penerima, produk, pembayaran, atau requestKey tidak valid.'});return;}
 const input=JSON.stringify([b.recipient.trim(),b.phone,b.address.trim(),b.productId,b.quantity,b.paymentMethod]);
 const old=db.prepare('SELECT * FROM delivery_orders WHERE user_id=? AND request_key=?').get(req.user!.id,b.requestKey);
 if(old){res.status(old.request_json===input?200:409).json(old.request_json===input?{order:shape(old)}:{error:'requestKey sudah dipakai untuk pesanan berbeda.'});return;}
 const product=db.prepare('SELECT * FROM products WHERE id=?').get(b.productId);
 if(!product){res.status(400).json({error:'Produk tidak tersedia.'});return;}
 const result=db.prepare(`INSERT INTO delivery_orders(user_id,request_key,request_json,recipient,phone,address,product_id,product_name,quantity,unit_price,payment_method) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(req.user!.id,b.requestKey,input,b.recipient.trim(),b.phone,b.address.trim(),product.id,product.name,b.quantity,product.price,b.paymentMethod);
 res.status(201).json({order:shape(db.prepare('SELECT * FROM delivery_orders WHERE id=?').get(result.lastInsertRowid)!)});
});
delivery.get('/admin/shipping-settings',(_req,res)=>res.json({settings:db.prepare('SELECT * FROM shipping_settings WHERE id=1').get()}));
delivery.put('/admin/shipping-settings',(req,res)=>{
 const b=req.body||{};
 if(![b.base,b.per_km,b.service,b.discount_value].every(money)||!['fixed','percent'].includes(b.discount_type)||(b.discount_type==='percent'&&b.discount_value>100)){res.status(400).json({error:'Tarif harus rupiah bulat nonnegatif; persen 0–100.'});return;}
 db.prepare('UPDATE shipping_settings SET base=?,per_km=?,service=?,discount_type=?,discount_value=? WHERE id=1').run(b.base,b.per_km,b.service,b.discount_type,b.discount_value);
 res.json({settings:db.prepare('SELECT * FROM shipping_settings WHERE id=1').get()});
});
delivery.post('/admin/products',(req,res)=>{
 const b=req.body||{};
 if(typeof b.id!=='string'||!/^[-a-z0-9]{1,80}$/.test(b.id)||!text(b.name,120)||!money(b.price)||b.price===0){res.status(400).json({error:'ID, nama, atau harga produk tidak valid.'});return;}
 if(db.prepare('SELECT id FROM products WHERE id=?').get(b.id)){res.status(409).json({error:'ID produk sudah digunakan.'});return;}
 db.prepare('INSERT INTO products(id,name,price) VALUES (?,?,?)').run(b.id,b.name.trim(),b.price);res.status(201).json({ok:true});
});
delivery.patch('/admin/products/:id',(req,res)=>{
 const b=req.body||{};
 if(!text(b.name,120)||!money(b.price)||b.price===0){res.status(400).json({error:'Nama dan harga produk tidak valid.'});return;}
 const r=db.prepare('UPDATE products SET name=?,price=? WHERE id=?').run(b.name.trim(),b.price,String(req.params.id));
 res.status(r.changes?200:404).json(r.changes?{ok:true}:{error:'Produk tidak ditemukan.'});
});
// Shared owner/admin lookup. Proof bytes are never exposed in order listings.
delivery.use(['/delivery-orders/:id','/admin/delivery-orders/:id'],(req,res,next)=>{
 const id=String(req.params.id);
 if(!/^[1-9][0-9]*$/.test(id)){res.status(400).json({error:'ID tidak valid.'});return;}
 const o=db.prepare('SELECT * FROM delivery_orders WHERE id=?').get(id);
 if(!o||(req.user!.role!=='admin'&&o.user_id!==req.user!.id)){res.status(404).json({error:'Pesanan tidak ditemukan.'});return;}
 res.locals.order=o;next();
});
delivery.post('/admin/delivery-orders/:id/quote',(req,res)=>{
 const o=res.locals.order,b=req.body||{};
 if(!['awaiting_quote','awaiting_confirmation'].includes(o.status)){res.status(409).json({error:'Total sudah dikonfirmasi.'});return;}
 if(typeof b.distanceKm!=='number'||!Number.isFinite(b.distanceKm)||b.distanceKm<0||b.distanceKm>100||!money(b.courierCost)||!text(b.courier,80)||typeof b.codSupported!=='boolean'){res.status(400).json({error:'Isi jarak 0–100 km, biaya aktual kurir, nama kurir dan dukungan COD.'});return;}
 if(o.payment_method==='cod'&&!b.codSupported){res.status(400).json({error:'COD memerlukan kurir yang disepakati dapat menerima dan menyetorkan pembayaran.'});return;}
 const s=db.prepare('SELECT * FROM shipping_settings WHERE id=1').get()!;
 const estimate=Math.round(Number(s.base)+b.distanceKm*Number(s.per_km));
 // Actual external quote replaces distance estimate; service fee is charged once.
 const gross=b.courierCost+Number(s.service);
 const discount=Math.min(gross,s.discount_type==='percent'?Math.round(gross*Number(s.discount_value)/100):Number(s.discount_value));
 const shipping=gross-discount;
 const estimatedGross=estimate+Number(s.service);
 const estimatedDiscount=Math.min(estimatedGross,s.discount_type==='percent'?Math.round(estimatedGross*Number(s.discount_value)/100):Number(s.discount_value));
 const quote=JSON.stringify({distanceKm:b.distanceKm,estimatedShipping:estimatedGross-estimatedDiscount,estimatedCourierCost:estimate,courierCost:b.courierCost,service:s.service,discount,shipping,rates:s});
 db.prepare("UPDATE delivery_orders SET distance_km=?,shipping=?,quote_json=?,quote_version=quote_version+1,courier=?,cod_supported=?,status='awaiting_confirmation' WHERE id=?").run(b.distanceKm,shipping,quote,b.courier.trim(),b.codSupported?1:0,o.id);
 res.json({order:shape(db.prepare('SELECT * FROM delivery_orders WHERE id=?').get(o.id)!)});
});
delivery.post('/delivery-orders/:id/confirm',(req,res)=>{
 const o=res.locals.order;
 if(o.status!=='awaiting_confirmation'||req.body?.quoteVersion!==o.quote_version){res.status(409).json({error:'Muat ulang dan setujui penawaran ongkir terbaru.'});return;}
 db.prepare("UPDATE delivery_orders SET status=? WHERE id=?").run(o.payment_method==='transfer'?'awaiting_payment':'confirmed',o.id);
 res.json({ok:true});
});
delivery.post('/delivery-orders/:id/payment-proof',(req,res)=>{
 const o=res.locals.order,b=req.body||{};
 if(o.payment_method!=='transfer'||!['awaiting_payment','payment_review'].includes(o.status)){res.status(409).json({error:'Pesanan tidak menunggu bukti transfer.'});return;}
 if(!['image/png','image/jpeg'].includes(b.mime)||typeof b.base64!=='string'||!b.base64.length||b.base64.length>2800000||!/^[A-Za-z0-9+/]*={0,2}$/.test(b.base64)){res.status(400).json({error:'Gunakan PNG/JPEG maksimum 2 MB dalam base64.'});return;}
 const bytes=Buffer.from(b.base64,'base64');
 const valid=b.mime==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 if(!valid||bytes.length>2097152){res.status(400).json({error:'Format atau ukuran gambar tidak valid.'});return;}
 db.exec('BEGIN');
 try {db.prepare('INSERT INTO payment_proofs VALUES (?,?,?) ON CONFLICT(order_id) DO UPDATE SET mime=excluded.mime,bytes=excluded.bytes').run(o.id,b.mime,bytes);db.prepare("UPDATE delivery_orders SET status='payment_review',payment_status='review' WHERE id=?").run(o.id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 res.json({ok:true});
});
delivery.get('/admin/delivery-orders/:id/payment-proof',(req,res)=>{
 const p=db.prepare('SELECT * FROM payment_proofs WHERE order_id=?').get(res.locals.order.id);
 if(!p){res.status(404).json({error:'Bukti belum tersedia.'});return;}
 res.set('X-Content-Type-Options','nosniff').type(String(p.mime)).send(Buffer.from(p.bytes as Uint8Array));
});
delivery.post('/admin/delivery-orders/:id/verify-payment',(req,res)=>{
 const o=res.locals.order;
 if(o.status!=='payment_review'||typeof req.body?.approved!=='boolean'){res.status(409).json({error:'Bukti belum menunggu verifikasi atau keputusan tidak valid.'});return;}
 db.prepare('UPDATE delivery_orders SET payment_status=?,status=? WHERE id=?').run(req.body.approved?'paid':'rejected',req.body.approved?'confirmed':'awaiting_payment',o.id);res.json({ok:true});
});
delivery.post('/admin/delivery-orders/:id/status',(req,res)=>{
 const o=res.locals.order,b=req.body||{};
 const next:Record<string,string>={confirmed:'preparing',preparing:'shipped',shipped:'completed'};
 if(next[o.status]!==b.status){res.status(409).json({error:'Urutan status tidak valid.'});return;}
 if(b.status==='shipped'&&!text(b.tracking,200)){res.status(400).json({error:'Isi referensi pemesanan kurir.'});return;}
 if(b.status==='completed'&&o.payment_method==='cod'&&b.codReceived!==true){res.status(400).json({error:'Pastikan uang COD telah diterima toko.'});return;}
 db.prepare('UPDATE delivery_orders SET status=?,tracking=COALESCE(?,tracking),payment_status=? WHERE id=?').run(b.status,b.status==='shipped'?b.tracking.trim():null,b.status==='completed'?'paid':o.payment_status,o.id);res.json({ok:true});
});
