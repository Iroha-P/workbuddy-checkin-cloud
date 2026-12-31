import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const config = file => JSON.parse(readFileSync(new URL(file, root), 'utf8'));
try {
  const worker = config('wrangler.json');
  const oauth = config('wrangler.oauth.json');
  if (worker.workers_dev !== false || worker.preview_urls !== false ||
      worker.triggers.crons.length || worker.routes || worker.route ||
      oauth.name === worker.name || oauth.durable_objects || oauth.triggers.crons.length ||
      oauth.observability?.enabled !== false) throw Error();
  const tests = spawnSync(process.execPath, ['scripts/simulate.mjs'], {
    cwd: root, stdio: 'ignore', env: {}
  });
  if (tests.status !== 0) throw Error();
  console.log(JSON.stringify({
    configuration: 'offline_checks_passed', oauth: 'simulation_only',
    checkinAuthorization: 'unsupported', deployedByThisRun: false,
    next: '停止部署。需先确认获准的签到接口和授权方式。无需提供个人凭据。'
  }));
  process.exitCode = 2;
} catch {
  console.error('本地检查失败，请检查 Node 版本、默认配置及 模拟测试。禁止部署。');
  process.exitCode = 1;
}
