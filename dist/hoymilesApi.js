"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.HoymilesAPI = exports.BATTERY_MODES = void 0;
/**
 * Hoymiles S-Miles Cloud API client.
 *
 * TypeScript port of the multi-strategy auth + polling client originally
 * written in Python (hoymiles-dashboard/backend/hoymiles_api.py). Keeps the
 * three auth strategies (legacy MD5 v0, v3 web sha256, v3 EU/home argon2id)
 * and the real-time / energy-flow / battery-mode endpoints.
 */
const axios_1 = __importDefault(require("axios"));
const crypto_1 = require("crypto");
// ── Base URLs ────────────────────────────────────────────────────────────────
const BASE = 'https://neapi.hoymiles.com';
const EU_BASE = 'https://euapi.hoymiles.com';
// ── Auth endpoints ───────────────────────────────────────────────────────────
const AUTH_V0 = `${BASE}/iam/pub/0/auth/login`;
const AUTH_PRE_INSP = `${BASE}/iam/pub/3/auth/pre-insp`;
const AUTH_V3_LOGIN = `${BASE}/iam/pub/3/auth/login`;
const AUTH_EU_PRE_INSP = `${EU_BASE}/iam/pub/3/auth/pre-insp`;
const AUTH_EU_V3_LOGIN = `${EU_BASE}/iam/pub/3/auth/login`;
// ── Data endpoints ───────────────────────────────────────────────────────────
const STATIONS_URL = `${BASE}/pvm/api/0/station/select_by_page`;
const REAL_TIME_URL = `${BASE}/pvm-data/api/0/station/data/count_station_real_data`;
const BATTERY_READ_URL = `${BASE}/pvm-ctl/api/0/dev/setting/read`;
const BATTERY_STATUS_URL = `${BASE}/pvm-ctl/api/0/dev/setting/status`;
const BATTERY_SETTINGS_ACTION_ID = 1013;
exports.BATTERY_MODES = {
    1: 'Self-Consumption',
    2: 'Economy',
    3: 'Backup',
    4: 'Off-Grid',
    5: 'Self-Consumption + Max Power',
    6: 'Backup + Max Power',
    7: 'Peak Shaving',
    8: 'Time of Use',
};
function md5(text) {
    return (0, crypto_1.createHash)('md5').update(text).digest('hex');
}
function sha256Hex(text) {
    return (0, crypto_1.createHash)('sha256').update(text).digest('hex');
}
function sha256B64(text) {
    return (0, crypto_1.createHash)('sha256').update(text).digest('base64');
}
/** Parse a value that may be number, numeric string, "", "-" or null → number|null. */
function num(v) {
    if (v === null || v === undefined || v === '' || v === '-') {
        return null;
    }
    const f = typeof v === 'number' ? v : parseFloat(String(v));
    return Number.isFinite(f) ? f : null;
}
class HoymilesAPI {
    email;
    password;
    log;
    token = null;
    tokenExpiresAt = 0;
    http;
    constructor(email, password, log) {
        this.email = email;
        this.password = password;
        this.log = log;
        this.http = axios_1.default.create({
            timeout: 30_000,
            // Never throw on non-2xx — the API uses 200 + status field, and we want
            // to inspect error bodies ourselves.
            validateStatus: () => true,
        });
    }
    // ── Token helpers ──────────────────────────────────────────────────────────
    tokenOk() {
        return !!this.token && Date.now() < this.tokenExpiresAt - 60_000;
    }
    storeToken(token) {
        this.token = token;
        this.tokenExpiresAt = Date.now() + 7200_000; // 2 h
        this.log.info('Hoymiles auth successful, token cached for 2 h');
    }
    authHeaders() {
        const h = {
            'Content-Type': 'application/json',
            'User-Agent': 'HomeAssistant-HoymilesCloud',
        };
        if (this.token) {
            h['Authorization'] = this.token;
        }
        return h;
    }
    // ── Authentication ─────────────────────────────────────────────────────────
    async authenticate() {
        const strategies = [
            ['legacy-v0', () => this.authLegacyV0()],
            ['v3-web', () => this.authV3(AUTH_PRE_INSP, AUTH_V3_LOGIN, 'web', 'HomeAssistant-HoymilesCloud')],
            ['v3-home', () => this.authV3(AUTH_EU_PRE_INSP, AUTH_EU_V3_LOGIN, 'home', 'sma/ad/2.10.0/159/0')],
        ];
        for (const [name, strategy] of strategies) {
            try {
                if (await strategy()) {
                    return true;
                }
            }
            catch (err) {
                this.log.debug(`Auth strategy ${name} failed: ${err.message}`);
            }
        }
        this.log.error('All Hoymiles auth strategies failed — check email/password');
        return false;
    }
    async authLegacyV0() {
        const payload = { user_name: this.email, password: md5(this.password) };
        const resp = await this.http.post(AUTH_V0, payload, {
            headers: { 'Content-Type': 'application/json', 'User-Agent': 'HomeAssistant-HoymilesCloud' },
        });
        const data = resp.data ?? {};
        if (String(data.status) === '0' && data.message === 'success') {
            const token = data?.data?.token;
            if (token) {
                this.storeToken(token);
                this.log.debug('Auth via legacy v0 succeeded');
                return true;
            }
        }
        this.log.debug(`Legacy v0 auth failed: ${data.status} ${data.message}`);
        return false;
    }
    async authV3(preInspUrl, loginUrl, profile, userAgent) {
        const headers = { 'Content-Type': 'application/json', 'User-Agent': userAgent };
        const preResp = await this.http.post(preInspUrl, { u: this.email }, { headers });
        const pre = preResp.data ?? {};
        const preData = pre.data ?? ('n' in pre ? pre : {});
        let nonce = preData.n;
        const saltRaw = preData.a;
        if (!nonce) {
            this.log.debug(`v3/${profile} pre-insp returned no nonce`);
            return false;
        }
        let candidates;
        if (saltRaw) {
            try {
                const { argon2id } = await Promise.resolve().then(() => __importStar(require('hash-wasm')));
                const salt = this.decodeSalt(saltRaw);
                const hex = await argon2id({
                    password: this.password,
                    salt,
                    parallelism: 1,
                    iterations: 3,
                    memorySize: 32768, // KiB
                    hashLength: 32,
                    outputType: 'hex',
                });
                candidates = [['argon2', hex]];
            }
            catch (err) {
                this.log.warn(`argon2id unavailable, cannot complete salted v3 auth: ${err.message}`);
                return false;
            }
        }
        else {
            const md5pw = md5(this.password);
            candidates = [
                ['sha256_v3', `${md5pw}.${sha256B64(this.password)}`],
                ['sha256_hex', sha256Hex(this.password)],
            ];
        }
        for (let i = 0; i < candidates.length; i++) {
            const [variant, ch] = candidates[i];
            const loginResp = await this.http.post(loginUrl, { u: this.email, ch, n: nonce }, { headers });
            const resp = loginResp.data ?? {};
            if (String(resp.status) === '0' && resp.message === 'success') {
                const token = resp?.data?.token;
                if (token) {
                    this.storeToken(token);
                    this.log.debug(`Auth via v3/${profile}/${variant} succeeded`);
                    return true;
                }
            }
            this.log.debug(`v3/${profile}/${variant} login: ${resp.status} ${resp.message}`);
            // Refresh nonce before the next variant (nonces are single-use).
            if (i < candidates.length - 1) {
                try {
                    const r2 = await this.http.post(preInspUrl, { u: this.email }, { headers });
                    const pd2 = r2.data?.data ?? ('n' in (r2.data ?? {}) ? r2.data : {});
                    nonce = pd2.n ?? nonce;
                }
                catch {
                    /* keep previous nonce */
                }
            }
        }
        return false;
    }
    decodeSalt(raw) {
        const s = raw.trim();
        // hex?
        if (s.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(s)) {
            return Uint8Array.from(Buffer.from(s, 'hex'));
        }
        // base64?
        try {
            const b = Buffer.from(s, 'base64');
            if (b.length > 0) {
                return Uint8Array.from(b);
            }
        }
        catch {
            /* fall through */
        }
        return Uint8Array.from(Buffer.from(s, 'utf-8'));
    }
    async ensureAuth() {
        if (!this.tokenOk()) {
            const ok = await this.authenticate();
            if (!ok) {
                throw new Error('Hoymiles authentication failed');
            }
        }
    }
    // ── Generic POST ───────────────────────────────────────────────────────────
    async post(url, payload, retryOnAuth = true) {
        await this.ensureAuth();
        const resp = await this.http.post(url, payload, { headers: this.authHeaders() });
        const data = resp.data ?? {};
        // Token expired mid-session → clear and retry once.
        if (retryOnAuth && this.isAuthError(data)) {
            this.log.debug('Hoymiles token rejected, re-authenticating…');
            this.token = null;
            return this.post(url, payload, false);
        }
        return data;
    }
    isAuthError(data) {
        const status = String(data?.status ?? '');
        // Observed auth/token error statuses on the S-Miles Cloud API.
        return ['100', '102', '104', '106'].includes(status);
    }
    // ── API methods ────────────────────────────────────────────────────────────
    async getStations() {
        const resp = await this.post(STATIONS_URL, { page_size: 100, page_num: 1 });
        if (String(resp.status) === '0') {
            const list = resp?.data?.list ?? [];
            return list.map((s) => ({ id: String(s.id ?? ''), name: s.name ?? `Station ${s.id}` }));
        }
        this.log.error(`getStations failed: ${resp.status} ${resp.message}`);
        return [];
    }
    async getRealTimeRaw(stationId) {
        const resp = await this.post(REAL_TIME_URL, { sid: parseInt(stationId, 10) });
        if (String(resp.status) === '0') {
            return resp.data ?? {};
        }
        this.log.error(`getRealTimeData failed: ${resp.status} ${resp.message}`);
        return {};
    }
    async getBatteryMode(stationId) {
        try {
            const resp = await this.post(BATTERY_READ_URL, {
                action: BATTERY_SETTINGS_ACTION_ID,
                data: { sid: parseInt(stationId, 10) },
            });
            if (String(resp.status) !== '0') {
                return null;
            }
            let commandData = resp.data;
            if (typeof commandData === 'string' || typeof commandData === 'number') {
                commandData = await this.pollCommand(String(commandData));
            }
            if (commandData && typeof commandData === 'object') {
                const settings = commandData.data ?? {};
                if (settings && typeof settings === 'object') {
                    const payload = settings.data ?? settings;
                    const mode = payload?.mode;
                    return mode === undefined || mode === null ? null : Number(mode);
                }
            }
        }
        catch (err) {
            this.log.debug(`getBatteryMode failed: ${err.message}`);
        }
        return null;
    }
    async pollCommand(commandId, maxPolls = 10) {
        for (let i = 0; i < maxPolls; i++) {
            const resp = await this.http.post(BATTERY_STATUS_URL, { id: commandId }, { headers: this.authHeaders() });
            const inner = resp.data?.data ?? {};
            if (inner && typeof inner === 'object' && inner.code !== 2) {
                return inner;
            }
            await new Promise((r) => setTimeout(r, 1000));
        }
        return {};
    }
    /** Poll everything and return a normalised RealtimeStatus. */
    async getStatus(stationId, includeBatteryMode = true) {
        const rt = await this.getRealTimeRaw(stationId);
        const reflux = (rt && typeof rt === 'object' && rt.reflux_station_data) || {};
        const pvPowerW = num(rt.real_power);
        const gridPowerW = num(reflux.grid_power);
        const loadPowerW = num(reflux.load_power);
        const batteryPowerW = num(reflux.bms_power);
        const batterySocPct = num(reflux.bms_soc);
        const batteryAvailable = num(reflux.bms_power) !== null || num(reflux.bms_soc) !== null;
        let batteryModeId = null;
        let batteryModeName = 'Unknown';
        if (includeBatteryMode && batteryAvailable) {
            batteryModeId = await this.getBatteryMode(stationId);
            if (batteryModeId !== null) {
                batteryModeName = exports.BATTERY_MODES[batteryModeId] ?? `Mode ${batteryModeId}`;
            }
        }
        return {
            pvPowerW,
            gridPowerW,
            loadPowerW,
            batteryPowerW: batteryAvailable ? batteryPowerW : null,
            batterySocPct: batteryAvailable ? batterySocPct : null,
            batteryStoredKwh: null, // filled in by the platform if capacity is configured
            batteryAvailable,
            batteryModeId,
            batteryModeName,
            todayPvWh: num(rt.today_eq),
            todayGridImportWh: num(reflux.meter_b_in_eq),
            todayGridExportWh: num(reflux.meter_b_out_eq),
            todayPvToLoadWh: num(reflux.pv_to_load_eq),
            todayBatteryChargeWh: num(reflux.bms_in_eq),
            todayBatteryDischargeWh: num(reflux.bms_out_eq),
        };
    }
}
exports.HoymilesAPI = HoymilesAPI;
