import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dev = process.argv.includes('--dev');
const accountPort = process.env.PORT || 3001;
const env = {
  ...process.env,
  MG_INTERNAL_TOKEN: process.env.MG_INTERNAL_TOKEN || randomBytes(32).toString('hex'),
  ACCOUNTS_URL: process.env.ACCOUNTS_URL || `http://127.0.0.1:${accountPort}`,
  APP_ORIGIN: process.env.APP_ORIGIN || `http://127.0.0.1:${dev?5173:accountPort}`,
};
const children = [];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  children.forEach(child=>child.kill());
  process.exitCode=code;
}
function run(program,args,port) {
  const child=spawn(program,args,{stdio:'inherit',env:port ? {...env,PORT:String(port)} : env});
  children.push(child);
  child.on('error',error=>{console.error(error.message); stop(1);});
  child.on('exit',code=>stop(code??1));
}
const conda = process.platform==='win32' && process.env.USERPROFILE &&
  join(process.env.USERPROFILE,'anaconda3','envs','spinepose-local','python.exe');
const python = process.env.CAMERA_PYTHON || (conda && existsSync(conda) ? conda : 'python');
const tlsDir = mkdtempSync(join(tmpdir(), 'motionguard-analysis-'));
const certificate = join(tlsDir, 'analysis.pem');
const key = join(tlsDir, 'analysis.key');
const trust = join(tlsDir, 'trust.pem');
process.on('exit', () => {
  for (const file of [key, certificate, join(tlsDir,'analysis.server.pem'), trust])
    if (existsSync(file)) unlinkSync(file);
  rmdirSync(tlsDir);
});
Object.assign(env, {
  MG_ANALYSIS_TLS_CERT: certificate,
  MG_ANALYSIS_TLS_KEY: key,
  ANALYSIS_URL: 'https://127.0.0.1:3014',
  NODE_EXTRA_CA_CERTS: trust,
});
const prepared = spawnSync(python, ['-B','server/analysis_tls.py'], {env,stdio:'inherit'});
if (prepared.status !== 0) {
  console.error(prepared.error?.message || 'Не вдалося підготувати HTTPS для сервісу аналізу.');
  process.exit(1);
}
const extraCA = process.env.NODE_EXTRA_CA_CERTS;
writeFileSync(trust, readFileSync(certificate,'utf8') + (extraCA ? '\n'+readFileSync(extraCA,'utf8') : ''));
run(process.execPath,['server/exercise-service.js'],3011);
run(process.execPath,['server/session-service.js'],3012);
run(process.execPath,['server/camera-service.js'],3013);
run(python,['-u','server/analysis-service.py'],3014);
run(process.execPath,['server/index.js'],accountPort);
if (dev) run(process.execPath,['node_modules/vite/bin/vite.js','--config','vite.config.js']);
process.on('SIGINT',()=>stop());
process.on('SIGTERM',()=>stop());
