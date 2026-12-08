import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
const cwd=new URL('..',import.meta.url);
test('akun, otorisasi, pesanan, harga server, idempotensi, dan restart',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'kenmus-test-'));const dbPath=join(temp,'test.sqlite');
 const port=14387;const env={...process.env,DB_PATH:dbPath,PORT:String(port)};let child;
 async function start(){
  child=spawn(process.execPath,(process.env.TEST_COMPILED ? ['dist/index.js'] : ['--import','tsx','src/index.ts']),{cwd,env,stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
  for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${port}/api/health`)).ok)return;}catch{}await new Promise(r=>setTimeout(r,50));}
  throw Error(logs);
 }
 async function stop(){if(child&&child.exitCode===null){const done=once(child,'exit');child.kill();await done;}}
 async function req(path,{method='GET',body,cookie,origin}={}){
  const r=await fetch(`http://127.0.0.1:${port}/api${path}`,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...(origin?{Origin:origin}:{})},body:body?JSON.stringify(body):undefined});
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
 }
 try {
  execFileSync(process.execPath,['--import','tsx','--input-type=module','-e',`import {db} from './src/database.ts';import {hashPassword} from './src/security.ts';db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES (?,?,?,'admin')").run('Admin','admin@test.local',await hashPassword('Admin-test-12345'));db.close();`],{cwd,env,stdio:'pipe'});
  await start();
  assert.equal((await req('/orders')).status,401);
  const a=await req('/auth/register',{method:'POST',body:{name:'A',email:'a@test.local',password:'Customer123',role:'admin'}});
  assert.equal(a.status,201);assert.equal(a.data.user.role,'customer');assert.ok(a.cookie);
  const b=await req('/auth/register',{method:'POST',body:{name:'B',email:'b@test.local',password:'Customer123'}});
  assert.equal((await req('/auth/register',{method:'POST',body:{name:'A',email:'A@test.local',password:'Customer123'}})).status,409);
  assert.equal((await req('/auth/login',{method:'POST',body:{email:'a@test.local',password:'wrongpassword'}})).status,401);
  assert.equal((await req('/admin/orders',{cookie:a.cookie})).status,403);
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const input={name:'A',productId:'pouch-250',quantity:2,pickupDate:day,time:'15.00',requestKey:'test-request-key-12345',total:1,unitPrice:1};
  assert.equal((await req('/orders',{method:'POST',cookie:a.cookie,origin:'https://evil.test',body:input})).status,403);
  assert.equal((await req('/orders',{method:'POST',cookie:a.cookie,body:{...input,quantity:-1}})).status,400);
  assert.equal((await req('/orders',{method:'POST',cookie:a.cookie,body:{...input,pickupDate:'2020-01-01'}})).status,400);
  const order=await req('/orders',{method:'POST',cookie:a.cookie,body:input});
  assert.equal(order.status,201);assert.equal(order.data.order.total,84000);
  assert.equal((await req('/orders',{method:'POST',cookie:a.cookie,body:input})).data.order.id,order.data.order.id);
  assert.equal((await req('/orders',{method:'POST',cookie:a.cookie,body:{...input,quantity:3}})).status,409);
  assert.equal((await req('/orders',{cookie:b.cookie})).data.orders.length,0);
  assert.equal((await req('/orders',{cookie:a.cookie})).data.orders.length,1);
  const mobile=await req('/auth/login',{method:'POST',body:{email:'a@test.local',password:'Customer123',client:'mobile'}});
  assert.equal(typeof mobile.data.token,'string');
  const mobileOrders=await fetch(`http://127.0.0.1:${port}/api/orders`,{headers:{Authorization:`Bearer ${mobile.data.token}`}});
  assert.equal(mobileOrders.status,200);
  assert.equal((await mobileOrders.json()).orders[0].id,order.data.order.id);
  const mobileForbidden=await fetch(`http://127.0.0.1:${port}/api/admin/orders`,{headers:{Authorization:`Bearer ${mobile.data.token}`}});
  assert.equal(mobileForbidden.status,403);
  const admin=await req('/auth/login',{method:'POST',body:{email:'admin@test.local',password:'Admin-test-12345'}});
  assert.equal(admin.status,200);
  const path=`/admin/orders/${order.data.order.id}`;
  assert.equal((await req(path,{method:'PATCH',cookie:b.cookie,body:{status:'Siap diambil'}})).status,403);
  assert.equal((await req(path,{method:'PATCH',cookie:admin.cookie,body:{status:'Selesai'}})).status,400);
  assert.equal((await req(path,{method:'PATCH',cookie:admin.cookie,body:{status:'Siap diambil'}})).status,200);
  await stop();await start();
  assert.equal((await req('/auth/me',{cookie:a.cookie})).data.user.email,'a@test.local');
  assert.equal((await req('/orders',{cookie:a.cookie})).data.orders[0].status,'Siap diambil');
  assert.equal((await req(path,{method:'PATCH',cookie:admin.cookie,body:{status:'Selesai'}})).status,200);
  assert.equal((await req('/auth/logout',{method:'POST',cookie:a.cookie,body:{}})).status,200);
  assert.equal((await req('/auth/me',{cookie:a.cookie})).status,401);
  const db=new DatabaseSync(dbPath);assert.notEqual(db.prepare('SELECT password_hash FROM users WHERE email=?').get('a@test.local').password_hash,'Customer123');db.close();
 } finally {await stop();rmSync(temp,{recursive:true,force:true});}
});
