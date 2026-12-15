/** Affiche le code TOTP courant d'un secret base32 (démo / tests uniquement). */
import { currentTotpStep, totpAt } from '../common/crypto.js';

const secret = process.argv[2];
if (!secret) {
  console.error('usage: npm run totp -- <BASE32_SECRET>');
  process.exit(1);
}
const step = currentTotpStep();
console.log(totpAt(secret, step), `(valid ~${30 - (Math.floor(Date.now() / 1000) % 30)}s)`);
