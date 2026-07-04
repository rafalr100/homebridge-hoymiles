"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HoymilesPlatform = void 0;
const settings_1 = require("./settings");
const hoymilesApi_1 = require("./hoymilesApi");
const metrics_1 = require("./metrics");
const accessory_1 = require("./accessory");
const eve_1 = require("./eve");
const DEFAULT_POLL = 60; // seconds
const MIN_POLL = 15;
const AUTH_BACKOFF = [5, 15, 30, 60, 120]; // seconds
class HoymilesPlatform {
    log;
    Service;
    Characteristic;
    pluginVersion;
    config;
    eve;
    fakeGatoHistory;
    stationId = '';
    stationName = '';
    api;
    cachedAccessories = [];
    handlers = new Map();
    hoymiles;
    pollTimer;
    constructor(log, config, api) {
        this.log = log;
        this.api = api;
        this.config = config;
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
                this.log.error(`Hoymiles startup failed: ${err.message}`);
            });
        });
        this.api.on('shutdown', () => {
            if (this.pollTimer) {
                clearInterval(this.pollTimer);
            }
        });
    }
    /** Expose api.user etc. to accessory handlers. */
    get apiRef() {
        return this.api;
    }
    readVersion() {
        try {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            return require('../package.json').version ?? '1.0.0';
        }
        catch {
            return '1.0.0';
        }
    }
    /** Called by Homebridge for every accessory restored from disk cache. */
    configureAccessory(accessory) {
        this.log.debug(`Restoring cached accessory: ${accessory.displayName}`);
        this.cachedAccessories.push(accessory);
    }
    // ── Startup ──────────────────────────────────────────────────────────────────
    groupEnabled(group) {
        const g = this.config.groups;
        // Default: everything on unless explicitly disabled.
        return g?.[group] !== false;
    }
    async start() {
        this.hoymiles = new hoymilesApi_1.HoymilesAPI(this.config.email, this.config.password, this.log);
        // Optional Eve support.
        try {
            this.eve = (0, eve_1.createEveCharacteristics)(this.api);
        }
        catch (err) {
            this.log.debug(`Eve characteristics unavailable: ${err.message}`);
        }
        if (this.config.enableEveHistory !== false) {
            try {
                // eslint-disable-next-line @typescript-eslint/no-var-requires
                this.fakeGatoHistory = require('fakegato-history')(this.api);
            }
            catch {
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
    async discoverPlant() {
        if (this.config.plantId) {
            this.stationId = String(this.config.plantId);
            this.stationName = this.config.name || `Hoymiles ${this.stationId}`;
            return true;
        }
        for (let attempt = 0;; attempt++) {
            try {
                const stations = await this.hoymiles.getStations();
                if (stations.length > 0) {
                    this.stationId = stations[0].id;
                    this.stationName = stations[0].name;
                    this.log.info(`Discovered plant "${this.stationName}" (id=${this.stationId}).`);
                    return true;
                }
                this.log.warn('No stations returned for this account.');
            }
            catch (err) {
                this.log.warn(`Plant discovery failed: ${err.message}`);
            }
            if (attempt >= AUTH_BACKOFF.length + 3) {
                return false;
            }
            const delay = AUTH_BACKOFF[Math.min(attempt, AUTH_BACKOFF.length - 1)];
            await new Promise((r) => setTimeout(r, delay * 1000));
        }
    }
    // ── Accessory registration ──────────────────────────────────────────────────
    registerAccessories() {
        const hasCapacity = (this.config.batteryCapacityKwh ?? 0) > 0;
        const wanted = metrics_1.METRICS.filter((m) => this.groupEnabled(m.group) && (!m.requiresCapacity || hasCapacity));
        const wantedUuids = new Set();
        for (const metric of wanted) {
            const uuid = this.api.hap.uuid.generate(`hoymiles:${this.stationId}:${metric.key}`);
            wantedUuids.add(uuid);
            let accessory = this.cachedAccessories.find((a) => a.UUID === uuid);
            if (accessory) {
                accessory.displayName = metric.name;
                this.api.updatePlatformAccessories([accessory]);
            }
            else {
                accessory = new this.api.platformAccessory(metric.name, uuid);
                this.api.registerPlatformAccessories(settings_1.PLUGIN_NAME, settings_1.PLATFORM_NAME, [accessory]);
                this.log.info(`Added tile: ${metric.name}`);
            }
            this.handlers.set(metric.key, new accessory_1.HoymilesAccessory(this, accessory, metric));
        }
        // Remove tiles that are no longer wanted (group disabled / renamed metric).
        const stale = this.cachedAccessories.filter((a) => !wantedUuids.has(a.UUID));
        if (stale.length) {
            this.api.unregisterPlatformAccessories(settings_1.PLUGIN_NAME, settings_1.PLATFORM_NAME, stale);
            this.log.info(`Removed ${stale.length} stale tile(s).`);
        }
    }
    // ── Polling ──────────────────────────────────────────────────────────────────
    async pollOnce() {
        if (!this.hoymiles || !this.stationId) {
            return;
        }
        let status;
        try {
            const includeBatteryMode = this.groupEnabled('battery');
            status = await this.hoymiles.getStatus(this.stationId, includeBatteryMode);
        }
        catch (err) {
            this.log.warn(`Poll failed: ${err.message}`);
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
            }
            catch (err) {
                this.log.debug(`Accessory update failed: ${err.message}`);
            }
        }
        this.log.debug(`Poll OK | PV=${status.pvPowerW ?? '-'}W load=${status.loadPowerW ?? '-'}W ` +
            `grid=${status.gridPowerW ?? '-'}W batt=${status.batterySocPct ?? '-'}%`);
    }
}
exports.HoymilesPlatform = HoymilesPlatform;
