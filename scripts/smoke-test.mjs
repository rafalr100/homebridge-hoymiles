/**
 * Standalone smoke-test — verifies auth + real-time fetch against S-Miles Cloud
 * without Homebridge. Run after `npm run build`:
 *
 *   HOYMILES_EMAIL=you@example.com HOYMILES_PASSWORD='secret' node scripts/smoke-test.mjs
 *
 * Optionally set HOYMILES_PLANT_ID to skip auto-discovery.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { HoymilesAPI } = require('../dist/hoymilesApi.js');

const email = process.env.HOYMILES_EMAIL;
const password = process.env.HOYMILES_PASSWORD;
const plantId = process.env.HOYMILES_PLANT_ID;

if (!email || !password) {
  console.error('Set HOYMILES_EMAIL and HOYMILES_PASSWORD env vars first.');
  process.exit(1);
}

// Minimal Homebridge-compatible logger.
const log = {
  info: (...a) => console.log('[info]', ...a),
  warn: (...a) => console.log('[warn]', ...a),
  error: (...a) => console.error('[error]', ...a),
  debug: (...a) => console.log('[debug]', ...a),
  success: (...a) => console.log('[ok]', ...a),
  log: (...a) => console.log(...a),
};

const api = new HoymilesAPI(email, password, log);

const ok = await api.authenticate();
if (!ok) {
  console.error('❌ Authentication failed.');
  process.exit(2);
}
console.log('✅ Authenticated.');

let sid = plantId;
if (!sid) {
  const stations = await api.getStations();
  if (!stations.length) {
    console.error('❌ No stations found on this account.');
    process.exit(3);
  }
  console.log('Stations:', stations);
  sid = stations[0].id;
}
console.log(`Using plant id ${sid}`);

const status = await api.getStatus(sid, true);
console.log('\n── Real-time status ─────────────────────');
console.log(JSON.stringify(status, null, 2));
process.exit(0);
