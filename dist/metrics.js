"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.METRICS = void 0;
const pos = (v) => (v === null ? null : Math.max(v, 0));
const neg = (v) => (v === null ? null : Math.max(-v, 0));
const wh2kwh = (v) => (v === null ? null : v / 1000);
/**
 * Grid power sign convention on the reflux meter is >0 import / <0 export.
 * Battery bms_power is >0 discharge / <0 charge (confirmed against live data:
 * at night with PV=0 and grid≈0, a positive bms_power supplies the house load).
 * We split each bidirectional flow into two one-directional tiles so a Light
 * Sensor (which can't be negative) can represent it.
 */
exports.METRICS = [
    {
        key: 'pv_power',
        name: 'PV Production',
        kind: 'power',
        group: 'pvPower',
        extract: (s) => s.pvPowerW,
    },
    {
        key: 'load_power',
        name: 'House Load',
        kind: 'power',
        group: 'loadPower',
        extract: (s) => s.loadPowerW,
    },
    {
        key: 'grid_import_power',
        name: 'Grid Import',
        kind: 'power',
        group: 'gridPower',
        extract: (s) => pos(s.gridPowerW),
    },
    {
        key: 'grid_export_power',
        name: 'Grid Export',
        kind: 'power',
        group: 'gridPower',
        extract: (s) => neg(s.gridPowerW),
    },
    {
        key: 'battery_charge_power',
        name: 'Battery Charge',
        kind: 'power',
        group: 'battery',
        extract: (s) => neg(s.batteryPowerW), // <0 = charging
    },
    {
        key: 'battery_discharge_power',
        name: 'Battery Discharge',
        kind: 'power',
        group: 'battery',
        extract: (s) => pos(s.batteryPowerW), // >0 = discharging
    },
    {
        key: 'battery_soc',
        name: 'Battery',
        kind: 'soc',
        group: 'battery',
        extract: (s) => s.batterySocPct,
    },
    {
        key: 'battery_energy',
        name: 'Battery Energy',
        kind: 'energy',
        group: 'battery',
        requiresCapacity: true,
        extract: (s) => s.batteryStoredKwh,
    },
    {
        key: 'today_pv',
        name: 'PV Production Today',
        kind: 'energy',
        group: 'dailyEnergy',
        extract: (s) => wh2kwh(s.todayPvWh),
    },
    {
        key: 'today_grid_import',
        name: 'Grid Import Today',
        kind: 'energy',
        group: 'dailyEnergy',
        extract: (s) => wh2kwh(s.todayGridImportWh),
    },
    {
        key: 'today_grid_export',
        name: 'Grid Export Today',
        kind: 'energy',
        group: 'dailyEnergy',
        extract: (s) => wh2kwh(s.todayGridExportWh),
    },
    {
        key: 'today_battery_charge',
        name: 'Battery Charged Today',
        kind: 'energy',
        group: 'dailyEnergy',
        extract: (s) => wh2kwh(s.todayBatteryChargeWh),
    },
    {
        key: 'today_battery_discharge',
        name: 'Battery Discharged Today',
        kind: 'energy',
        group: 'dailyEnergy',
        extract: (s) => wh2kwh(s.todayBatteryDischargeWh),
    },
];
