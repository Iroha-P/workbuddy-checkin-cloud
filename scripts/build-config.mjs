import { readFile, writeFile } from 'node:fs/promises';

const mode = process.argv[2];
if (!['disabled', 'enabled'].includes(mode)) {
  throw new Error('Select exactly one Cron mode: disabled or enabled');
}
const config = JSON.parse(await readFile(new URL('../wrangler.json', import.meta.url), 'utf8'));
if (config.triggers?.crons?.length !== 0 || config.workers_dev !== false || config.preview_urls !== false) {
  throw new Error('Base configuration must keep Cron and public previews disabled');
}
config.triggers = { crons: mode === 'enabled' ? ['17 1,13 * * *'] : [] };
await writeFile(new URL('../.generated.wrangler.json', import.meta.url), `${JSON.stringify(config, null, 2)}\n`);
