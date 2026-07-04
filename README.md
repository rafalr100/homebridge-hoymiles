# homebridge-hoymiles

A [Homebridge](https://homebridge.io) plugin for **Hoymiles HIT/HYT inverters with battery storage**. It connects to the **S-Miles Cloud** (the same account as the S-Miles Home app / `global.hoymiles.com`) and exposes your plant's data to **Apple HomeKit** as tiles you can see in the **Home** app on iPhone/iPad/Mac.

The API client ports a proven client (three login strategies: legacy MD5, v3 web, v3 EU/argon2id).

---

## What you see in Apple Home

HomeKit has no native "solar / energy" accessory type, so the data is mapped onto existing accessory types. Each metric is its own accessory = its own **tile** you can rename and place in any room:

| Tile | HomeKit type | Value |
|---|---|---|
| PV Production | light sensor | current PV power in **W** (shown as "lx") |
| House Load | light sensor | current load in W |
| Grid Import / Grid Export | light sensor | power from/to grid in W |
| Battery Charge / Battery Discharge | light sensor | battery power in W |
| Battery | humidity sensor + battery service | SoC in **%**, charging indicator, low-battery alert |
| Battery Energy | light sensor | stored energy in **kWh** (SoC% × capacity) — only when `batteryCapacityKwh` is set |
| Today's production / import / export / charge / discharge | light sensor | daily totals in **kWh** |

> **Why "lux / humidity"?** This is the standard HomeKit trick — the Apple Home app can only render tiles for known sensor types. The number is correct (W or %); only the unit label is nominal. For proper **graphs** of production/consumption, install the **Eve** app — the plugin adds Eve characteristics (W/kWh) and history.

---

## Requirements

- Homebridge ≥ 1.8 (Node.js ≥ 18)
- An S-Miles Cloud account with a connected Hoymiles HIT/HYT inverter

---

## Installation

This plugin is not published to npm yet, so install it directly from GitHub **on the machine that runs Homebridge**.

### From GitHub (recommended for now)

```bash
sudo npm install -g YOUR_GITHUB_USERNAME/homebridge-hoymiles
```

The compiled output (`dist/`) is committed, so this installs without a build step. Then restart Homebridge and configure the platform (via Config UI X **Settings**, or in `config.json`).

### From a local clone (for development)

```bash
git clone https://github.com/YOUR_GITHUB_USERNAME/homebridge-hoymiles.git
cd homebridge-hoymiles
npm install
npm run build
sudo npm install -g .   # or: npm link
```

Restart Homebridge afterwards.

---

## Configuration (`config.json`)

```json
{
  "platforms": [
    {
      "platform": "HoymilesSolar",
      "name": "Hoymiles",
      "email": "you@example.com",
      "password": "your_password",
      "plantId": "",
      "pollInterval": 60,
      "batteryCapacityKwh": 0,
      "enableEveHistory": true,
      "groups": {
        "pvPower": true,
        "loadPower": true,
        "gridPower": true,
        "battery": true,
        "dailyEnergy": true
      }
    }
  ]
}
```

| Field | Default | Description |
|---|---|---|
| `email` / `password` | — | S-Miles Cloud credentials. Enter the plain password — the plugin hashes it. |
| `plantId` | auto | Plant ID. Empty = auto-discover the first plant on the account. |
| `pollInterval` | `60` | How often to poll the API, in seconds (min. 15). |
| `batteryCapacityKwh` | — | Usable storage capacity in kWh. Set it to add a "Battery Energy" (kWh) tile. Empty/0 hides the tile. |
| `enableEveHistory` | `true` | History/graphs in the Eve app (requires `fakegato-history`). Tiles work regardless. |
| `groups.*` | all `true` | Which data groups to expose as tiles. |

---

## Quick test before running in Homebridge

Verify that login and data retrieval work for your account:

```bash
npm install
npm run build
HOYMILES_EMAIL="you@example.com" HOYMILES_PASSWORD="password" node scripts/smoke-test.mjs
```

The script logs in, discovers the plant and prints the current status (PV power, grid, load, battery, daily totals).

---

## Notes

- **Grid / battery power sign.** Confirmed against live data: `grid_power` >0 = import / <0 = export; `bms_power` >0 = discharge / <0 = charge. The mapping lives in [`src/metrics.ts`](src/metrics.ts).
- **Cloud data.** The plugin polls the S-Miles Cloud; it does not talk to the inverter locally — it works while the inverter has connectivity to the Hoymiles cloud.
- Unofficial integration. Hoymiles may change the API without notice.

## License
MIT
