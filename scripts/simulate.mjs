import {spawnSync} from 'node:child_process';

// Run the actual Worker tests with mocked network and in-memory storage.
const run = spawnSync(process.execPath, [
  '--permission', '--allow-fs-read=.', '--test',
  process.allowedNodeEnvironmentFlags.has('--test-isolation')
    ? '--test-isolation=none' : '--experimental-test-isolation=none',
  'test/worker.test.mjs', 'test/oauth-check.test.mjs'
], {cwd:new URL('../',import.meta.url), env:{}, stdio:'inherit'});
process.exitCode = run.status ?? 1;
