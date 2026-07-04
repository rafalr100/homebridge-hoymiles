"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createEveCharacteristics = createEveCharacteristics;
/**
 * Build the Eve characteristic subclasses against this Homebridge instance's
 * hap-nodejs. Must be called after the API is available.
 */
function createEveCharacteristics(api) {
    const { Characteristic, Formats, Perms } = api.hap;
    class CurrentConsumption extends Characteristic {
        static UUID = 'E863F10D-079E-48FF-8F27-9C2605A29F52';
        constructor() {
            super('Consumption', CurrentConsumption.UUID, {
                format: "float" /* Formats.FLOAT */,
                unit: 'W',
                minValue: 0,
                maxValue: 1_000_000,
                minStep: 0.1,
                perms: ["pr" /* Perms.PAIRED_READ */, "ev" /* Perms.NOTIFY */],
            });
            this.value = this.getDefaultValue();
        }
    }
    class TotalConsumption extends Characteristic {
        static UUID = 'E863F10C-079E-48FF-8F27-9C2605A29F52';
        constructor() {
            super('Total Consumption', TotalConsumption.UUID, {
                format: "float" /* Formats.FLOAT */,
                unit: 'kWh',
                minValue: 0,
                maxValue: 1_000_000,
                minStep: 0.001,
                perms: ["pr" /* Perms.PAIRED_READ */, "ev" /* Perms.NOTIFY */],
            });
            this.value = this.getDefaultValue();
        }
    }
    return {
        CurrentConsumption,
        TotalConsumption,
    };
}
