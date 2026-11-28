// `shopify app dev` command for the web process (shopify.web.toml): migrates the session database,
// then starts React Router dev.
//
// One session database per Shopify app. This project runs as more than one app (the development app
// "Customprinter1" by default, "The Combo Forge" with --config combo-forge). Sessions are stored by
// shop only, so with one shared file the app found the OTHER app's offline token for the dev store.
// Shopify accepts that token (it is valid for the shop), so nothing replaced it, and everything the
// app did (writing brix.app_url, the Packs checkout discount and its settings) went to the other app.
// The CLI passes the running app's client id as SHOPIFY_API_KEY, so each app gets its own file next
// to the configured one: file:./session.sqlite -> file:./session-<client id>.sqlite. A new file
// starts empty; the first time the app is opened in the admin it gets its own token.
import { spawn, spawnSync } from 'node:child_process';

const env = { ...process.env };
const apiKey = String(env.SHOPIFY_API_KEY || '').replace(/[^A-Za-z0-9]/g, '');
const configured = env.SESSION_DATABASE_URL || 'file:./session.sqlite';
if (apiKey && /^file:/.test(configured)) {
  const match = configured.match(/^(file:.*?)(\.sqlite|\.db)?$/i);
  env.SESSION_DATABASE_URL = `${match[1]}-${apiKey}${match[2] || '.sqlite'}`;
  console.log(`[dev] session database for app ${apiKey}: ${env.SESSION_DATABASE_URL}`);
}

const shell = process.platform === 'win32';
const migrate = spawnSync('npx', ['prisma', 'migrate', 'deploy', '--schema=prisma/session/schema.prisma'], { stdio: 'inherit', env, shell });
if (migrate.status !== 0) process.exit(migrate.status || 1);

const dev = spawn('npx', ['react-router', 'dev'], { stdio: 'inherit', env, shell });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => dev.kill(signal));
dev.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
