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

The color between monitors is an inverse-distance estimate: it fills gaps, it does not measure them. The model covers a grid about 40 km wide, so local peaks show up in the monitor readings, not in the model.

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
