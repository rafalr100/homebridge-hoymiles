/**
 * Dynamic Homebridge platform for Hoymiles. Authenticates against S-Miles
 * Cloud, discovers the plant (or uses a configured id), registers one
 * accessory per enabled metric, then polls on an interval and pushes updates.
 */
import type {
  API,
  Characteristic,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';

import { PLATFORM_NAME, PLUGIN_NAME } from './settings';
import { HoymilesAPI, RealtimeStatus } from './hoymilesApi';
import { METRICS, MetricGroup } from './metrics';
import { HoymilesAccessory } from './accessory';
import { createEveCharacteristics, EveCharacteristics } from './eve';

const DEFAULT_POLL = 60; // seconds
const MIN_POLL = 15;
const AUTH_BACKOFF = [5, 15, 30, 60, 120]; // seconds

interface HoymilesConfig extends PlatformConfig {
  email?: string;
  password?: string;
  plantId?: string;
  pollInterval?: number;
  enableEveHistory?: boolean;
  batteryCapacityKwh?: number;
  groups?: Partial<Record<MetricGroup, boolean>>;
}

export class HoymilesPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;
  public readonly pluginVersion: string;

  public readonly config: HoymilesConfig;
  public eve?: EveCharacteristics;
  public fakeGatoHistory?: any;

  public stationId = '';
  public stationName = '';

  private readonly api: API;
  private readonly cachedAccessories: PlatformAccessory[] = [];
  private readonly handlers = new Map<string, HoymilesAccessory>();
  private hoymiles?: HoymilesAPI;
  private pollTimer?: NodeJS.Timeout;

  constructor(
    public readonly log: Logging,
    config: PlatformConfig,
    api: API,
  ) {
    this.api = api;
    this.config = config as HoymilesConfig;
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;
    this.pluginVersion = this.readVersion();

    if (!this.config.email || !this.config.password) {
      this.log.error('Missing "email" / "password" in config — Hoymiles platform disabled.');
      return;
    }

    this.api.on('didFinishLaunching', () => {
      // Never let a startup error escape as an unhandled rejection.
      this.start().catch((err) => {
        this.log.error(`Hoymiles startup failed: ${(err as Error).message}`);
      });
    });
    this.api.on('shutdown', () => {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
      }
    });
  }

  /** Expose api.user etc. to accessory handlers. */
  public get apiRef(): API {
    return this.api;
  }

  private readVersion(): string {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      return require('../package.json').version ?? '1.0.0';
    } catch {
      return '1.0.0';
    }
  }

  /** Called by Homebridge for every accessory restored from disk cache. */
  configureAccessory(accessory: PlatformAccessory): void {
    this.log.debug(`Restoring cached accessory: ${accessory.displayName}`);
    this.cachedAccessories.push(accessory);
  }

  // ── Startup ──────────────────────────────────────────────────────────────────

  private groupEnabled(group: MetricGroup): boolean {
    const g = this.config.groups;
    // Default: everything on unless explicitly disabled.
    return g?.[group] !== false;
  }

  private async start(): Promise<void> {
    this.hoymiles = new HoymilesAPI(this.config.email!, this.config.password!, this.log);

    // Optional Eve support.
    try {
      this.eve = createEveCharacteristics(this.api);
    } catch (err) {
      this.log.debug(`Eve characteristics unavailable: ${(err as Error).message}`);
    }
    if (this.config.enableEveHistory !== false) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        this.fakeGatoHistory = require('fakegato-history')(this.api);
      } catch {
        this.log.info('fakegato-history not installed — Eve energy graphs disabled (tiles still work).');
      }
    }

    if (!(await this.discoverPlant())) {
      this.log.error('Could not determine plant id — will not register accessories.');
      return;
    }

    this.registerAccessories();

    // Initial poll immediately, then on the configured interval.
    await this.pollOnce();
    const interval = Math.max(MIN_POLL, this.config.pollInterval ?? DEFAULT_POLL) * 1000;
    this.pollTimer = setInterval(() => void this.pollOnce(), interval);
    this.log.info(`Hoymiles polling every ${interval / 1000}s for plant "${this.stationName}".`);
  }

  private async discoverPlant(): Promise<boolean> {
    if (this.config.plantId) {
      this.stationId = String(this.config.plantId);
      this.stationName = this.config.name || `Hoymiles ${this.stationId}`;
      return true;
    }

    for (let attempt = 0; ; attempt++) {
      try {
        const stations = await this.hoymiles!.getStations();
        if (stations.length > 0) {
          this.stationId = stations[0].id;
          this.stationName = stations[0].name;
          this.log.info(`Discovered plant "${this.stationName}" (id=${this.stationId}).`);
          return true;
        }
        this.log.warn('No stations returned for this account.');
      } catch (err) {
        this.log.warn(`Plant discovery failed: ${(err as Error).message}`);
      }
      if (attempt >= AUTH_BACKOFF.length + 3) {
        return false;
      }
      const delay = AUTH_BACKOFF[Math.min(attempt, AUTH_BACKOFF.length - 1)];
      await new Promise((r) => setTimeout(r, delay * 1000));
    }
  }

  // ── Accessory registration ──────────────────────────────────────────────────

  private registerAccessories(): void {
    const hasCapacity = (this.config.batteryCapacityKwh ?? 0) > 0;
    const wanted = METRICS.filter(
      (m) => this.groupEnabled(m.group) && (!m.requiresCapacity || hasCapacity),
    );
    const wantedUuids = new Set<string>();

    for (const metric of wanted) {
      const uuid = this.api.hap.uuid.generate(`hoymiles:${this.stationId}:${metric.key}`);
      wantedUuids.add(uuid);

      let accessory = this.cachedAccessories.find((a) => a.UUID === uuid);
      if (accessory) {
        accessory.displayName = metric.name;
        this.api.updatePlatformAccessories([accessory]);
      } else {
        accessory = new this.api.platformAccessory(metric.name, uuid);
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.log.info(`Added tile: ${metric.name}`);
      }
      this.handlers.set(metric.key, new HoymilesAccessory(this, accessory, metric));
    }

    // Remove tiles that are no longer wanted (group disabled / renamed metric).
    const stale = this.cachedAccessories.filter((a) => !wantedUuids.has(a.UUID));
    if (stale.length) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      this.log.info(`Removed ${stale.length} stale tile(s).`);
    }
  }

  // ── Polling ──────────────────────────────────────────────────────────────────

  private async pollOnce(): Promise<void> {
    if (!this.hoymiles || !this.stationId) {
      return;
    }
    let status: RealtimeStatus;
    try {
      const includeBatteryMode = this.groupEnabled('battery');
      status = await this.hoymiles.getStatus(this.stationId, includeBatteryMode);
    } catch (err) {
      this.log.warn(`Poll failed: ${(err as Error).message}`);
      return;
    }

    // Derive stored battery energy (kWh) from SoC × configured usable capacity.
    const capacity = this.config.batteryCapacityKwh ?? 0;
    if (capacity > 0 && status.batterySocPct !== null) {
      status.batteryStoredKwh = Math.round((status.batterySocPct / 100) * capacity * 1000) / 1000;
    }

    for (const handler of this.handlers.values()) {
      try {
        handler.update(status);
      } catch (err) {
        this.log.debug(`Accessory update failed: ${(err as Error).message}`);
      }
    }

    this.log.debug(
      `Poll OK | PV=${status.pvPowerW ?? '-'}W load=${status.loadPowerW ?? '-'}W ` +
        `grid=${status.gridPowerW ?? '-'}W batt=${status.batterySocPct ?? '-'}%`,
    );
  }
}
