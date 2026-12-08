import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
export async function hashPassword(password: string) {
 const salt = randomBytes(16).toString('hex');
 return `${salt}:${(await derive(password,salt,64) as Buffer).toString('hex')}`;
}
export async function checkPassword(password: string, hash: string) {
 const [salt, stored] = hash.split(':');
 const actual = await derive(password,salt,64) as Buffer;
 return timingSafeEqual(Buffer.from(stored,'hex'), actual);
}
export const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export const token = () => randomBytes(32).toString('hex');
