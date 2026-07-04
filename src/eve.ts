/**
 * Custom Elgato Eve characteristics. Adding these to a service makes the Eve
 * app show proper "current power (W)" and "total consumption (kWh)" readouts,
 * and (together with fakegato-history) draw real energy graphs — something the
 * stock Apple Home app cannot do for energy data.
 *
 * The UUIDs are the well-known Eve energy UUIDs used across the Homebridge
 * ecosystem.
 */
import type { API } from 'homebridge';

export interface EveCharacteristics {
  // Typed loosely: HAP's addCharacteristic / updateCharacteristic overloads
  // disagree on the exact constructor shape for custom characteristics.
  CurrentConsumption: any; // Watts
  TotalConsumption: any; // kWh
}

/**
 * Build the Eve characteristic subclasses against this Homebridge instance's
 * hap-nodejs. Must be called after the API is available.
 */
export function createEveCharacteristics(api: API): EveCharacteristics {
  const { Characteristic, Formats, Perms } = api.hap;

  class CurrentConsumption extends Characteristic {
    static readonly UUID = 'E863F10D-079E-48FF-8F27-9C2605A29F52';
    constructor() {
      super('Consumption', CurrentConsumption.UUID, {
        format: Formats.FLOAT,
        unit: 'W',
        minValue: 0,
        maxValue: 1_000_000,
        minStep: 0.1,
        perms: [Perms.PAIRED_READ, Perms.NOTIFY],
      });
      this.value = this.getDefaultValue();
    }
  }

  class TotalConsumption extends Characteristic {
    static readonly UUID = 'E863F10C-079E-48FF-8F27-9C2605A29F52';
    constructor() {
      super('Total Consumption', TotalConsumption.UUID, {
        format: Formats.FLOAT,
        unit: 'kWh',
        minValue: 0,
        maxValue: 1_000_000,
        minStep: 0.001,
        perms: [Perms.PAIRED_READ, Perms.NOTIFY],
      });
      this.value = this.getDefaultValue();
    }
  }

  return {
    CurrentConsumption,
    TotalConsumption,
  };
}
