import {defineConfig, type Plugin} from 'vite';
import react from '@vitejs/plugin-react';
import {handleSearch} from './src/lib/searchCore.ts';

// In development, answer /api/search with the same code the Pages Function runs in production.
// AIRSHED_FAIL_SEARCH=1 makes every provider fail, to test the "search unavailable" state.
function devApi(): Plugin {
  return {
    name: 'airshed-dev-api',
    configureServer(server) {
      server.middlewares.use('/api/search', async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const failing: typeof fetch = async () => {
          throw new Error('provider down (test)');
        };
        const out = await handleSearch(url, process.env.AIRSHED_FAIL_SEARCH ? failing : fetch, {ARCGIS_API_KEY: process.env.ARCGIS_API_KEY});
        res.statusCode = out.status;
        out.headers.forEach((v: string, k: string) => res.setHeader(k, v));
        res.end(await out.text());
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), devApi()],
});
