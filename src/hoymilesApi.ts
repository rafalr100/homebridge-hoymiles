/**
 * Hoymiles S-Miles Cloud API client.
 *
 * TypeScript port of the multi-strategy auth + polling client originally
 * written in Python (hoymiles-dashboard/backend/hoymiles_api.py). Keeps the
 * three auth strategies (legacy MD5 v0, v3 web sha256, v3 EU/home argon2id)
 * and the real-time / energy-flow / battery-mode endpoints.
 */
import axios, { AxiosInstance } from 'axios';
import { createHash } from 'crypto';
import type { Logging } from 'homebridge';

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

export const BATTERY_MODES: Record<number, string> = {
  1: 'Self-Consumption',
  2: 'Economy',
  3: 'Backup',
  4: 'Off-Grid',
  5: 'Self-Consumption + Max Power',
  6: 'Backup + Max Power',
  7: 'Peak Shaving',
  8: 'Time of Use',
};

// ── Types ────────────────────────────────────────────────────────────────────
export interface Station {
  id: string;
  name: string;
}

/** Normalised real-time snapshot. All power in Watts, energy in Wh, soc in %. */
export interface RealtimeStatus {
  pvPowerW: number | null;
  gridPowerW: number | null; // signed: >0 import, <0 export
  loadPowerW: number | null;
  batteryPowerW: number | null; // signed: >0 discharge, <0 charge
  batterySocPct: number | null;
  batteryStoredKwh: number | null; // computed from soc × configured capacity
  batteryAvailable: boolean;
  batteryModeId: number | null;
  batteryModeName: string;
  todayPvWh: number | null;
  todayGridImportWh: number | null;
  todayGridExportWh: number | null;
  todayPvToLoadWh: number | null;
  todayBatteryChargeWh: number | null;
  todayBatteryDischargeWh: number | null;
}

function md5(text: string): string {
  return createHash('md5').update(text).digest('hex');
}
function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
function sha256B64(text: string): string {
  return createHash('sha256').update(text).digest('base64');
}

/** Parse a value that may be number, numeric string, "", "-" or null → number|null. */
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '' || v === '-') {
    return null;
  }
  const f = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(f) ? f : null;
}

export class HoymilesAPI {
  private token: string | null = null;
  private tokenExpiresAt = 0;
  private readonly http: AxiosInstance;

  constructor(
    private readonly email: string,
    private readonly password: string,
    private readonly log: Logging,
  ) {
    this.http = axios.create({
      timeout: 30_000,
      // Never throw on non-2xx — the API uses 200 + status field, and we want
      // to inspect error bodies ourselves.
      validateStatus: () => true,
    });
  }

  // ── Token helpers ──────────────────────────────────────────────────────────

  private tokenOk(): boolean {
    return !!this.token && Date.now() < this.tokenExpiresAt - 60_000;
  }

  private storeToken(token: string): void {
    this.token = token;
    this.tokenExpiresAt = Date.now() + 7200_000; // 2 h
    this.log.info('Hoymiles auth successful, token cached for 2 h');
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'HomeAssistant-HoymilesCloud',
    };
    if (this.token) {
      h['Authorization'] = this.token;
    }
    return h;
  }

  // ── Authentication ─────────────────────────────────────────────────────────

  async authenticate(): Promise<boolean> {
    const strategies: Array<[string, () => Promise<boolean>]> = [
      ['legacy-v0', () => this.authLegacyV0()],
      ['v3-web', () => this.authV3(AUTH_PRE_INSP, AUTH_V3_LOGIN, 'web', 'HomeAssistant-HoymilesCloud')],
      ['v3-home', () => this.authV3(AUTH_EU_PRE_INSP, AUTH_EU_V3_LOGIN, 'home', 'sma/ad/2.10.0/159/0')],
    ];
    for (const [name, strategy] of strategies) {
      try {
        if (await strategy()) {
          return true;
        }
      } catch (err) {
        this.log.debug(`Auth strategy ${name} failed: ${(err as Error).message}`);
      }
    }
    this.log.error('All Hoymiles auth strategies failed — check email/password');
    return false;
  }

  private async authLegacyV0(): Promise<boolean> {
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

  private async authV3(
    preInspUrl: string,
    loginUrl: string,
    profile: string,
    userAgent: string,
  ): Promise<boolean> {
    const headers = { 'Content-Type': 'application/json', 'User-Agent': userAgent };

    const preResp = await this.http.post(preInspUrl, { u: this.email }, { headers });
    const pre = preResp.data ?? {};
    const preData = pre.data ?? ('n' in pre ? pre : {});
    let nonce: string | undefined = preData.n;
    const saltRaw: string | undefined = preData.a;

    if (!nonce) {
      this.log.debug(`v3/${profile} pre-insp returned no nonce`);
      return false;
    }

    let candidates: Array<[string, string]>;
    if (saltRaw) {
      try {
        const { argon2id } = await import('hash-wasm');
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
      } catch (err) {
        this.log.warn(`argon2id unavailable, cannot complete salted v3 auth: ${(err as Error).message}`);
        return false;
      }
    } else {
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
        } catch {
          /* keep previous nonce */
        }
      }
    }
    return false;
  }

  private decodeSalt(raw: string): Uint8Array {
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
    } catch {
      /* fall through */
    }
    return Uint8Array.from(Buffer.from(s, 'utf-8'));
  }

  private async ensureAuth(): Promise<void> {
    if (!this.tokenOk()) {
      const ok = await this.authenticate();
      if (!ok) {
        throw new Error('Hoymiles authentication failed');
      }
    }
  }

  // ── Generic POST ───────────────────────────────────────────────────────────

  private async post(url: string, payload: unknown, retryOnAuth = true): Promise<any> {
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

  private isAuthError(data: any): boolean {
    const status = String(data?.status ?? '');
    // Observed auth/token error statuses on the S-Miles Cloud API.
    return ['100', '102', '104', '106'].includes(status);
  }

  // ── API methods ────────────────────────────────────────────────────────────

  async getStations(): Promise<Station[]> {
    const resp = await this.post(STATIONS_URL, { page_size: 100, page_num: 1 });
    if (String(resp.status) === '0') {
      const list = resp?.data?.list ?? [];
      return list.map((s: any) => ({ id: String(s.id ?? ''), name: s.name ?? `Station ${s.id}` }));
    }
    this.log.error(`getStations failed: ${resp.status} ${resp.message}`);
    return [];
  }

  private async getRealTimeRaw(stationId: string): Promise<any> {
    const resp = await this.post(REAL_TIME_URL, { sid: parseInt(stationId, 10) });
    if (String(resp.status) === '0') {
      return resp.data ?? {};
    }
    this.log.error(`getRealTimeData failed: ${resp.status} ${resp.message}`);
    return {};
  }

  async getBatteryMode(stationId: string): Promise<number | null> {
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
    } catch (err) {
      this.log.debug(`getBatteryMode failed: ${(err as Error).message}`);
    }
    return null;
  }

  private async pollCommand(commandId: string, maxPolls = 10): Promise<any> {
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
  async getStatus(stationId: string, includeBatteryMode = true): Promise<RealtimeStatus> {
    const rt = await this.getRealTimeRaw(stationId);
    const reflux = (rt && typeof rt === 'object' && rt.reflux_station_data) || {};

    const pvPowerW = num(rt.real_power);
    const gridPowerW = num(reflux.grid_power);
    const loadPowerW = num(reflux.load_power);
    const batteryPowerW = num(reflux.bms_power);
    const batterySocPct = num(reflux.bms_soc);

    const batteryAvailable =
      num(reflux.bms_power) !== null || num(reflux.bms_soc) !== null;

    let batteryModeId: number | null = null;
    let batteryModeName = 'Unknown';
    if (includeBatteryMode && batteryAvailable) {
      batteryModeId = await this.getBatteryMode(stationId);
      if (batteryModeId !== null) {
        batteryModeName = BATTERY_MODES[batteryModeId] ?? `Mode ${batteryModeId}`;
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
