// The map has two kinds of coverage, kept apart on purpose:
//   - monitor coverage: every AirNow monitor in California, current readings only (the overview);
//   - detailed coverage: a few regions that also get a day of monitor history, the estimate surface,
//     official contours, wind and neighborhood (census tract) layers.
// A region without detailed layers is not "clean": it simply has fewer layers, and the map says so.
import {km, type LngLat} from './geo';

export type BBox = {west: number; south: number; east: number; north: number};
export type Detail = 'full' | 'pilot' | null;
export type Region = {
  id: string;
  name: string;
  short: string;
  bbox: BBox; // the preset view, and for detailed regions the extent of history, surface and wind
  counties: string[]; // FIPS codes: which weather alerts belong to this region
  detail: Detail;
  detailCounties: string[]; // counties whose census tracts load when zoomed in
  tractZoom: number; // tracts load only at this zoom or closer, so phones never pull a whole metro
  anchor: LngLat; // a reference city for forecasts
  anchorName: string;
  district: {name: string; href: string};
};

export const REGIONS: Region[] = [
  {
    id: 'fresno',
    name: 'Fresno and the Central Valley',
    short: 'Fresno',
    bbox: {west: -121.4, south: 35.55, east: -117.95, north: 37.95},
    counties: ['06019', '06039', '06031', '06107'],
    detail: 'full',
    detailCounties: ['06019'],
    tractZoom: 6.5,
    anchor: [-119.7871, 36.7378],
    anchorName: 'Fresno',
    district: {name: 'San Joaquin Valley Air District', href: 'https://www.valleyair.org'},
  },
  {
    id: 'la',
    name: 'Los Angeles and the Inland Empire',
    short: 'Los Angeles',
    bbox: {west: -119.45, south: 33.35, east: -116.55, north: 34.85},
    counties: ['06037', '06059', '06065', '06071', '06111'],
    detail: 'pilot',
    detailCounties: ['06037', '06059', '06065', '06071', '06111'],
    tractZoom: 9,
    anchor: [-118.2437, 34.0522],
    anchorName: 'Los Angeles',
    district: {name: 'South Coast AQMD', href: 'https://www.aqmd.gov'},
  },
  {
    id: 'bay',
    name: 'San Francisco Bay Area',
    short: 'Bay Area',
    bbox: {west: -123.1, south: 36.95, east: -121.2, north: 38.6},
    counties: ['06001', '06013', '06041', '06055', '06075', '06081', '06085', '06095', '06097'],
    detail: null,
    detailCounties: [],
    tractZoom: 99,
    anchor: [-122.4194, 37.7749],
    anchorName: 'San Francisco',
    district: {name: 'Bay Area AQMD', href: 'https://www.baaqmd.gov'},
  },
  {
    id: 'sac',
    name: 'Sacramento',
    short: 'Sacramento',
    bbox: {west: -122.1, south: 38.05, east: -120.75, north: 39.1},
    counties: ['06067', '06061', '06113', '06017', '06101', '06115'],
    detail: null,
    detailCounties: [],
    tractZoom: 99,
    anchor: [-121.4944, 38.5816],
    anchorName: 'Sacramento',
    district: {name: 'Sacramento Metropolitan AQMD', href: 'https://www.airquality.org'},
  },
  {
    id: 'sd',
    name: 'San Diego',
    short: 'San Diego',
    bbox: {west: -117.65, south: 32.53, east: -116.0, north: 33.5},
    counties: ['06073'],
    detail: null,
    detailCounties: [],
    tractZoom: 99,
    anchor: [-117.1611, 32.7157],
    anchorName: 'San Diego',
    district: {name: 'San Diego County APCD', href: 'https://www.sdapcd.org'},
  },
];

export const DETAIL_REGIONS = REGIONS.filter((r) => r.detail);
/** Below this zoom the map is the statewide overview: monitors only, nothing detailed is fetched. */
export const DETAIL_MIN_ZOOM = 6.6;
export const CA_VIEW = {center: [-119.3, 37.25] as LngLat, zoom: 5.2};

export const inBox = (b: BBox, [lng, lat]: LngLat) => lng >= b.west && lng <= b.east && lat >= b.south && lat <= b.north;
export const boxesTouch = (a: BBox, b: BBox) => a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
export const bboxParam = (b: BBox) => `${b.west},${b.south},${b.east},${b.north}`;

/**
 * The preset region a point belongs to, by county: Mammoth Lakes sits inside Fresno's box but in Mono
 * County, so it belongs to no preset. `fips` undefined (outlines not loaded, or offshore) falls back to
 * the boxes, where presets overlap the one whose centre is closer.
 */
export function regionAt(at: LngLat | null, fips?: string | null): Region | null {
  if (!at) return null;
  if (fips) return REGIONS.find((r) => r.counties.includes(fips)) ?? null;
  const hits = REGIONS.filter((r) => inBox(r.bbox, at));
  hits.sort((a, b) => km(at, a.anchor) - km(at, b.anchor));
  return hits[0] ?? null;
}

/** The detailed region for a view: only when zoomed in past the overview and centred inside one. */
export function detailFor(center: LngLat, zoom: number, fips?: string | null): Region | null {
  if (zoom < DETAIL_MIN_ZOOM) return null;
  const r = regionAt(center, fips);
  return r?.detail ? r : null;
}
