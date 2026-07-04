# homebridge-hoymiles

Plugin [Homebridge](https://homebridge.io) dla falowników **Hoymiles HIT/HYT z magazynem energii**. Łączy się z chmurą **S-Miles Cloud** (to samo konto co aplikacja S-Miles Home / `global.hoymiles.com`) i wystawia dane instalacji do **Apple HomeKit** jako kafelki, które widać w aplikacji **Dom (Home)** na iPhone/iPad/Mac.

Klient API jest portem sprawdzonego klienta z projektu `hoymiles-dashboard` (3 strategie logowania: legacy MD5, v3 web, v3 EU/argon2id).

---

## Co widać w Apple Home

HomeKit nie ma natywnego typu „solar/energia", więc dane są mapowane na istniejące typy akcesoriów. Każda metryka to osobne akcesorium = osobny **kafelek**, który możesz nazwać i umieścić w dowolnym pokoju:

| Kafelek | Typ HomeKit | Wartość |
|---|---|---|
| Produkcja PV | czujnik światła | bieżąca moc PV w **W** (pokazane jako „lx") |
| Zużycie domu | czujnik światła | bieżące obciążenie w W |
| Pobór z sieci / Oddawanie do sieci | czujnik światła | moc z/do sieci w W |
| Ładowanie / Rozładowanie baterii | czujnik światła | moc baterii w W |
| Bateria | czujnik wilgotności + serwis baterii | SOC w **%**, wskaźnik ładowania, alarm niskiego stanu |
| Bateria (energia) | czujnik światła | zapas energii w **kWh** (SOC% × pojemność) — tylko gdy podasz `batteryCapacityKwh` |
| Produkcja/pobór/eksport/ład./rozład. **dziś** | czujnik światła | dzienne sumy w **kWh** |

> **Dlaczego „lux/wilgotność"?** To standardowy trik w HomeKit — Apple Home potrafi pokazać jako kafelek tylko znane typy czujników. Liczba się zgadza (W lub %), tylko jednostka w etykiecie jest umowna. Dla ładnych **wykresów** produkcji/zużycia zainstaluj aplikację **Eve** — plugin dokłada charakterystyki Eve (W/kWh) i historię.

---

## Wymagania

- Homebridge ≥ 1.6 (Node.js ≥ 18)
- Konto S-Miles Cloud z podłączonym falownikiem Hoymiles HIT/HYT

---

## Instalacja

### Przez Homebridge Config UI X (zalecane)
1. W zakładce **Plugins** wyszukaj `homebridge-hoymiles` i zainstaluj.
2. Kliknij **Settings** i podaj e-mail + hasło do S-Miles Cloud.
3. Zostaw **Plant ID** puste, aby wykryć instalację automatycznie.
4. Zapisz i zrestartuj Homebridge.

### Ręcznie
```bash
npm install -g homebridge-hoymiles
```
i dodaj platformę do `config.json` (patrz niżej).

---

## Konfiguracja (`config.json`)

```json
{
  "platforms": [
    {
      "platform": "HoymilesSolar",
      "name": "Hoymiles",
      "email": "twoj@email.com",
      "password": "twoje_haslo",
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

| Pole | Domyślnie | Opis |
|---|---|---|
| `email` / `password` | — | Dane logowania do S-Miles Cloud. Hasło podaj zwykłe — plugin sam je hashuje. |
| `plantId` | auto | ID instalacji. Puste = wykryj pierwszą instalację konta. |
| `pollInterval` | `60` | Co ile sekund odpytywać API (min. 15). |
| `batteryCapacityKwh` | — | Użyteczna pojemność magazynu w kWh. Podaj, aby dodać kafelek „Bateria (energia)" w kWh. Puste/0 = kafelek ukryty. |
| `enableEveHistory` | `true` | Historia/wykresy w aplikacji Eve (wymaga `fakegato-history`). Kafelki działają niezależnie. |
| `groups.*` | wszystkie `true` | Które grupy danych wystawić jako kafelki. |

---

## Szybki test przed uruchomieniem w Homebridge

Sprawdź, że logowanie i pobieranie danych działa dla Twojego konta:

```bash
npm install
npm run build
HOYMILES_EMAIL="twoj@email.com" HOYMILES_PASSWORD="haslo" node scripts/smoke-test.mjs
```

Skrypt zaloguje się, wykryje instalację i wypisze bieżący status (moc PV, sieć, obciążenie, bateria, dzienne sumy).

---

## Uwagi

- **Znak mocy sieci/baterii.** Konwencja potwierdzona na żywych danych: `grid_power` >0 = pobór z sieci / <0 = oddawanie; `bms_power` >0 = rozładowanie / <0 = ładowanie baterii. Mapowanie jest w [`src/metrics.ts`](src/metrics.ts).
- **Dane z chmury.** Plugin odpytuje S-Miles Cloud, nie łączy się z falownikiem lokalnie — działa gdy falownik ma łączność z chmurą Hoymiles.
- Nieoficjalna integracja. Hoymiles może zmienić API bez zapowiedzi.

## Licencja
MIT
