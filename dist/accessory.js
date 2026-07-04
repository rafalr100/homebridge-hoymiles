"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HoymilesAccessory = void 0;
const LUX_MIN = 0.0001; // HomeKit CurrentAmbientLightLevel floor
const LUX_MAX = 100_000;
class HoymilesAccessory {
    platform;
    accessory;
    metric;
    service;
    batteryService;
    history;
    constructor(platform, accessory, metric) {
        this.platform = platform;
        this.accessory = accessory;
        this.metric = metric;
        const { Service, Characteristic } = this.platform;
        // ── Accessory information ────────────────────────────────────────────────
        (this.accessory.getService(Service.AccessoryInformation) ??
            this.accessory.addService(Service.AccessoryInformation))
            .setCharacteristic(Characteristic.Manufacturer, 'Hoymiles')
            .setCharacteristic(Characteristic.Model, this.platform.stationName || 'S-Miles Cloud')
            .setCharacteristic(Characteristic.SerialNumber, `${this.platform.stationId}-${metric.key}`)
            .setCharacteristic(Characteristic.FirmwareRevision, this.platform.pluginVersion);
        switch (metric.kind) {
            case 'soc':
                this.setupSoc();
                break;
            case 'power':
            case 'energy':
                this.setupLightSensor();
                break;
        }
        this.setupEve();
        this.setupHistory();
    }
    get displayName() {
        return this.accessory.displayName;
    }
    // ── Service setup ────────────────────────────────────────────────────────────
    setupLightSensor() {
        const { Service, Characteristic } = this.platform;
        this.service =
            this.accessory.getService(Service.LightSensor) ??
                this.accessory.addService(Service.LightSensor, this.displayName);
        this.service.setCharacteristic(Characteristic.Name, this.displayName);
        // Widen the allowed range so multi-kW values are accepted.
        this.service
            .getCharacteristic(Characteristic.CurrentAmbientLightLevel)
            .setProps({ minValue: LUX_MIN, maxValue: LUX_MAX, minStep: 0.0001 });
    }
    setupSoc() {
        const { Service, Characteristic } = this.platform;
        // Humidity sensor → gives a clean "NN %" tile in Apple Home.
        this.service =
            this.accessory.getService(Service.HumiditySensor) ??
                this.accessory.addService(Service.HumiditySensor, this.displayName);
        this.service.setCharacteristic(Characteristic.Name, this.displayName);
        // Battery service → charging indicator + low-battery flag on the tile.
        this.batteryService =
            this.accessory.getService(Service.Battery) ??
                this.accessory.addService(Service.Battery, `${this.displayName} Battery`);
    }
    setupEve() {
        const eve = this.platform.eve;
        if (!eve) {
            return;
        }
        // Attach the relevant Eve characteristic so the Eve app shows W / kWh.
        const CharClass = this.metric.kind === 'energy' ? eve.TotalConsumption : eve.CurrentConsumption;
        if (!this.service.testCharacteristic(CharClass)) {
            this.service.addCharacteristic(CharClass);
        }
    }
    setupHistory() {
        if (!this.platform.config.enableEveHistory) {
            return;
        }
        // Only power metrics get a meaningful history graph.
        if (this.metric.kind !== 'power') {
            return;
        }
        const FakeGato = this.platform.fakeGatoHistory;
        if (!FakeGato) {
            return;
        }
        try {
            this.history = new FakeGato('energy', this.accessory, {
                log: this.platform.log,
                storage: 'fs',
                path: this.platform.apiRef.user.persistPath(),
            });
        }
        catch (err) {
            this.platform.log.debug(`fakegato history init failed for ${this.displayName}: ${err.message}`);
        }
    }
    // ── Live update ──────────────────────────────────────────────────────────────
    update(status) {
        const { Characteristic } = this.platform;
        const value = this.metric.extract(status);
        if (this.metric.kind === 'soc') {
            this.updateSoc(status, value);
            return;
        }
        // power / energy → Light Sensor lux value.
        const lux = value === null ? LUX_MIN : Math.min(Math.max(value, LUX_MIN), LUX_MAX);
        this.service.updateCharacteristic(Characteristic.CurrentAmbientLightLevel, lux);
        // Eve characteristic mirrors the real value (W or kWh).
        const eve = this.platform.eve;
        if (eve && value !== null) {
            const CharClass = this.metric.kind === 'energy' ? eve.TotalConsumption : eve.CurrentConsumption;
            if (this.service.testCharacteristic(CharClass)) {
                this.service.updateCharacteristic(CharClass, Math.max(value, 0));
            }
        }
        // History log (power only).
        if (this.history && this.metric.kind === 'power' && value !== null) {
            try {
                this.history.addEntry({ time: Math.floor(Date.now() / 1000), power: Math.max(value, 0) });
            }
            catch {
                /* non-fatal */
            }
        }
    }
    updateSoc(status, soc) {
        const { Characteristic } = this.platform;
        const pct = soc === null ? 0 : Math.min(Math.max(soc, 0), 100);
        this.service.updateCharacteristic(Characteristic.CurrentRelativeHumidity, pct);
        if (this.batteryService) {
            this.batteryService.updateCharacteristic(Characteristic.BatteryLevel, pct);
            this.batteryService.updateCharacteristic(Characteristic.StatusLowBattery, pct < 10
                ? Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW
                : Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL);
            // batteryPowerW <0 charging, >0 discharging (confirmed against live data).
            const power = status.batteryPowerW;
            const charging = power !== null && power < 0
                ? Characteristic.ChargingState.CHARGING
                : Characteristic.ChargingState.NOT_CHARGING;
            this.batteryService.updateCharacteristic(Characteristic.ChargingState, charging);
        }
    }
}
exports.HoymilesAccessory = HoymilesAccessory;
