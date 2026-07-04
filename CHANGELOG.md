# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-07-04

### Added
- Initial release.
- Connects to the Hoymiles S-Miles Cloud API (legacy MD5, v3 web sha256 and
  v3 EU/argon2id auth strategies).
- Exposes the following as Apple Home tiles (dynamic platform):
  - Current PV production (W)
  - House load (W)
  - Grid import / export (W)
  - Battery charge / discharge power (W)
  - Battery state of charge (%) with a Battery service (charging + low-battery)
  - Optional battery stored energy (kWh), when `batteryCapacityKwh` is set
  - Daily energy totals (kWh): production, grid import/export, battery charge/discharge
- Eve custom characteristics (W / kWh) and optional fakegato-history graphs.
- `config.schema.json` for the Homebridge Config UI settings screen.
- Automatic plant discovery when `plantId` is left empty.
