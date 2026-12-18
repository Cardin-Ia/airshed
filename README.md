# Airshed

Live air quality for California, starting with Fresno County.

**Live site: https://airshed.pages.dev**

A live map of the air across Fresno County. Click any spot, search an address or type coordinates to see:

- the air quality there now, estimated from the nearest monitors;
- the monitors themselves and what they measure;
- a model forecast for the next four days;
- the weather, and whether an inversion is holding pollution down;
- that neighborhood's long-run pollution burden.

Layers stack on the map so you can see where bad air today meets neighborhoods that already carry the most.

## Live data

Every source is public and needs no key. Each visitor's browser pulls it directly and refreshes it on a timer.

| Source | What it gives | Refresh |
| --- | --- | --- |
| [EPA AirNow](https://www.airnow.gov) | Hourly monitor readings across the county, with about a day of history, plus the official AQI contours | 10 to 15 min |
| [Open-Meteo](https://open-meteo.com) | Model pollutants and forecast for any point; wind, mixing height and temperatures aloft | 15 to 30 min |
| [National Weather Service](https://www.weather.gov/hnx/) | Active alerts for Fresno County | 5 min |
| [NIFC wildfire incidents](https://data-nifc.opendata.arcgis.com) | Current wildfires, filtered to fires of 10 acres or more found in the last 45 days and not contained | 15 min |
| [CalEnviroScreen 4.0](https://oehha.ca.gov/calenviroscreen) | Pollution and health burden for each census tract (2021) | Stored in `public/data` |

### Measured, estimated, modeled

Every number is labeled as one of three kinds. The rules live in `src/lib/trust.ts`.

- **Measured.** Within 2 km (1.2 mi) of a reporting monitor, the site shows that monitor's own reading.
- **Estimated.** From 2 km out to 25 km (16 mi) from the nearest reporting monitor, the site shows an inverse-distance estimate from monitors within 50 km.
- **No nearby measurements.** Past 25 km, the site shows no number, not a guess.
- **Modeled.** The Open-Meteo / Copernicus CAMS forecast covers a grid about 40 km wide, so local peaks appear in the monitor readings, not the model.

These distances follow EPA's monitor siting scales (40 CFR Part 58, Appendix D): neighborhood scale is 0.5 to 4 km and urban scale 4 to 50 km. 2 km is the middle of neighborhood scale, 25 km is half of urban scale, and 50 km is the edge of urban scale.

**Freshness.** AirNow posts hourly, usually one to two hours late. A reading counts as current for 3 hours after it is observed. Older readings are shown only as a labeled last known value and are never used in an estimate. Live, the cutoff is measured from the clock, so a stalled feed shows as stale. In replay, it is measured from the replayed hour.

**Times.** "Observed" is the monitor hour. "Checked" is when the page last fetched the feed.

### Coverage: monitors everywhere, detail in two regions

Two kinds of coverage are kept apart (`src/lib/regions.ts`):

| Region | Live monitors | Detailed layers |
|---|---|---|
| All of California | Yes: every AirNow monitor, last 4 hours only | No |
| Fresno and the Central Valley | Yes | Full: 26 h history and replay, estimate surface, official contours, wind, census tracts (Fresno County) |
| Los Angeles and the Inland Empire | Yes | Pilot: the same layers; tracts for LA, Orange, Riverside, San Bernardino and Ventura counties |
| San Francisco Bay Area, Sacramento, San Diego | Yes | Not yet: monitors only |

LA was picked as the pilot because it had the most reporting monitors of the candidates (43 of 67 in the last 3 hours, against 34 of 58 in the Bay Area).
Detailed layers load only for the detailed region in view and past zoom 6.6; tracts load in chunks of about 300 by the map's bounds (LA from zoom 9), so the statewide view and phones never pull a whole metro. A region without detail shows monitors and nothing between them: an empty map is never shown as clean air. Weather alerts follow the selected place's region or county. The valley inversion story shows only while Fresno is in view.

Static files: `node scripts/fetch-static.mjs` (Fresno city limits, statewide towns) and `node scripts/fetch-regions.mjs` (county outlines, tract chunks).

### History, smoke and long-term burden

- **Daily history** (place card, Details): measured daily AQI for one named monitor over 30 or 90 days. A picked monitor is used as is; a place uses the nearest monitor with daily records within 25 km (16 mi). No averaging across stations. Daily AQI is the highest of that day's PM2.5 24-hour, ozone 8-hour and PM10 values; the dominant pollutant is the one that set it. The panel shows the coverage denominator ("44 of 90 days with data"), and missing days stay gaps. Source: AirNow daily files (preliminary, about a day behind). EPA AQS, the quality-assured record, is used where it has the day once `AQS_EMAIL` and `AQS_KEY` are set as repository secrets; it runs weeks to months behind. A dashed CAMS model line (Open-Meteo daily peak) can be laid over it, labeled as modeled.
- **Satellite smoke**: NOAA Hazard Mapping System plumes, traced by analysts on GOES imagery, with density, observation window and source. Separate from wildfire incident markers. Overhead smoke is not a ground-level reading; smoke under cloud is not traced. A feed that is down or over a day old shows as unavailable, never as "no smoke".
- **Long-term pollution burden**: CalEnviroScreen 5.0 (OEHHA, final, July 2026) on 2020 census tracts. Tract IDs were checked against TIGERweb's 2020 tracts: Fresno 225 of 225, Los Angeles 2,495 of 2,498 (the rest are water-only tracts). Missing values stay missing. The neighborhood section filters tracts with an estimated AQI of 101+ today AND a burden at the 90th percentile or above, side by side, and says plainly that the two timescales differ and that overlap is not cause.

History and smoke are built every three hours by `.github/workflows/data.yml` (`scripts/build-data.mjs`) and published on the `data` branch, read from raw.githubusercontent.com.

### Security, privacy and accessibility

- **Headers** (`public/_headers`): a Content Security Policy that allows scripts only from the site itself and network requests only to the eight data and tile hosts listed, plus HSTS, nosniff, no framing, a strict referrer policy and a Permissions-Policy that allows geolocation for this site only. Checked against all three designs with no violations.
- **Privacy** (`/privacy.html`): no accounts, cookies, analytics or forms. Preferences stay in local storage. "Use my location" never enters the URL and leaves the device only rounded to about 1 km. Search text goes through the site's own function, which keeps nothing.
- **Supply chain**: `npm audit` clean; the data workflow pins its actions to commit SHAs; no keys in the repository or bundle (the optional AQS key lives in repository secrets).
- **Accessibility**: one h1 and no skipped heading levels, labeled landmarks, named controls, no horizontal scroll at 320 px, 24 px minimum targets, text contrast at least 4.5:1 in all three designs (AQI numbers on the light designs use the text colour with a category underline), keyboard order header, search, card, time, then the map, and reduced-motion and small-screen versions of every animation.

## Run it

```sh
npm install
npm run dev
```

`node scripts/fetch-static.mjs` refreshes the county outline, town names and census tracts in `public/data`.

## Built with

React, Vite, [Astryx](https://www.npmjs.com/package/@astryxdesign/core), [MapLibre GL](https://maplibre.org), [Motion](https://motion.dev) and [Anime.js](https://animejs.com).

Map data comes from OpenStreetMap contributors through OpenFreeMap and OpenMapTiles. Terrain comes from Mapzen on AWS Open Data. The typeface is Instrument Sans, under the SIL Open Font License (`src/styles/OFL.txt`).

This is not an official health advisory. For decisions, follow the San Joaquin Valley Air District and AirNow.
