import { createInterface } from 'node:readline/promises';
import { db } from './database.js';
import { hashPassword } from './security.js';
const rl=createInterface({input:process.stdin,output:process.stdout});
try {
 const name=(await rl.question('Nama admin: ')).trim();
 const email=(await rl.question('Email admin: ')).trim().toLowerCase();
 console.log('Kata sandi terlihat saat diketik di terminal ini.');
 const password=await rl.question('Kata sandi admin (minimal 12 karakter): ');
 if(!name||name.length>60||!/^\S+@\S+\.\S+$/.test(email)||email.length>254||password.length<12||password.length>128)throw Error('Nama/email tidak valid atau kata sandi harus 12–128 karakter.');
 if(db.prepare('SELECT id FROM users WHERE email=?').get(email))throw Error('Email sudah terdaftar. Gunakan email admin baru.');
 db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES (?,?,?,'admin')").run(name,email,await hashPassword(password));
 console.log('Admin berhasil dibuat. Masuk melalui halaman /login website.');
} catch(e){console.error(e instanceof Error ? e.message : "Gagal membuat admin");process.exitCode=1;}finally{rl.close();db.close();}
