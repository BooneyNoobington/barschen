/**
 * Small admin helper, e.g. inside the container:
 *   node server/cli.ts list-users
 *   node server/cli.ts reset-password <nickname|email> <new-password>
 *   node server/cli.ts backup /data/barschen-backup.db
 */
import fs from 'node:fs';
import path from 'node:path';
import { backup } from 'node:sqlite';
import { config } from './config.ts';
import { Store } from './db.ts';
import { hashPassword } from './auth.ts';
import { passwordError } from '../shared/validate.ts';

const [command, ...args] = process.argv.slice(2);
const store = new Store(path.join(config.dataDir, 'barschen.db'));

function fail(msg: string): never {
  console.error(msg);
  store.close();
  process.exit(1);
}

switch (command) {
  case 'list-users': {
    const users = store.listUsers();
    if (!users.length) console.log('No users yet.');
    for (const u of users) console.log(`${String(u.id).padStart(4)}  ${u.nickname.padEnd(24)}  ${u.email}`);
    break;
  }
  case 'reset-password': {
    const [login, password] = args;
    if (!login || !password) fail('Usage: reset-password <nickname|email> <new-password>');
    const err = passwordError(password);
    if (err) fail(`Password rejected: ${err}`);
    const user = store.userByLogin(login) ?? store.userByLogin(login.toLowerCase());
    if (!user) fail(`No user "${login}".`);
    store.setPassword(user.id, await hashPassword(password));
    store.deleteUserSessions(user.id);
    console.log(`Password for ${user.nickname} reset; existing sessions were logged out.`);
    break;
  }
  case 'backup': {
    // Consistent copy of the live database (safe while the server is running).
    const [target] = args;
    if (!target) fail('Usage: backup <file>');
    if (fs.existsSync(target)) fail(`${target} already exists.`);
    const pages = await backup(store.db, target);
    console.log(`Backup written to ${target} (${pages} pages).`);
    break;
  }
  default:
    console.log('Commands:\n  list-users\n  reset-password <nickname|email> <new-password>\n  backup <file>');
}
store.close();
