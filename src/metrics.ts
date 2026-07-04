/**
 * Declarative catalogue of the metrics we expose to HomeKit, and how each one
 * is extracted from a RealtimeStatus snapshot.
 *
 * HomeKit has no native "solar / energy" accessory type, so we map:
 *   - power  (W)   → Light Sensor  (lux value == Watts)      + Eve "Watt"
 *   - energy (kWh) → Light Sensor  (lux value == kWh today)  + Eve "kWh"
 *   - soc    (%)   → Humidity Sensor (%) + a Battery service
 *
 * Each metric becomes its own accessory → its own tile in the Apple Home app,
 * so the user can name / place them individually.
 */
import type { RealtimeStatus } from './hoymilesApi';

export type MetricKind = 'power' | 'energy' | 'soc';

/** Config group toggles — everything defaults to on. */
export type MetricGroup =
  | 'pvPower'
  | 'loadPower'
  | 'gridPower'
  | 'battery'
  | 'dailyEnergy';

export interface MetricDef {
  /** Stable key used to derive the accessory UUID. */
  key: string;
  /** Default display name (user can rename the tile in Home). */
  name: string;
  kind: MetricKind;
  group: MetricGroup;
  /** Only register this tile when a battery capacity is configured. */
  requiresCapacity?: boolean;
  /** Extract the numeric value (Watts, kWh or %) from a status snapshot. */
  extract: (s: RealtimeStatus) => number | null;
}

const pos = (v: number | null): number | null => (v === null ? null : Math.max(v, 0));
const neg = (v: number | null): number | null => (v === null ? null : Math.max(-v, 0));
const wh2kwh = (v: number | null): number | null => (v === null ? null : v / 1000);

/**
 * Grid power sign convention on the reflux meter is >0 import / <0 export.
 * Battery bms_power is >0 discharge / <0 charge (confirmed against live data:
 * at night with PV=0 and grid≈0, a positive bms_power supplies the house load).
 * We split each bidirectional flow into two one-directional tiles so a Light
 * Sensor (which can't be negative) can represent it.
 */
export const METRICS: MetricDef[] = [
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
