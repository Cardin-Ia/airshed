// Cloudflare Pages Function:
//   GET /api/search?q=&lat=&lon=&near=   suggestions for what is typed (California first)
//   GET /api/search?ref=&q=              coordinates for the suggestion that was picked
// The geocoder key, if set, is the Pages secret ARCGIS_API_KEY: it is added here and never sent to the
// browser. The map position arrives already rounded to about 1 km.
import {handleSearch, type SearchEnv} from '../../src/lib/searchCore.ts';

type Ctx = {request: Request; env: SearchEnv};

export const onRequestGet = async ({request, env}: Ctx): Promise<Response> => handleSearch(new URL(request.url), fetch, env);
