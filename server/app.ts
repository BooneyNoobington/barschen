import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { Server } from 'socket.io';
import { config } from './config.ts';
import { Store } from './db.ts';
import { Sessions } from './auth.ts';
import { createApi } from './api.ts';
import { GameManager } from './games.ts';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
export const VERSION = pkg.version;

export interface RunningServer {
  port: number;
  /** Save games and shut everything down. */
  close(): Promise<void>;
}

export function startServer(opts: { port: number; host: string; dataDir: string; staticDir: string }): Promise<RunningServer> {
  const store = new Store(path.join(opts.dataDir, 'barschen.db'));
  const sessions = new Sessions(store);

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) {
    const v = config.trustProxy;
    app.set('trust proxy', /^\d+$/.test(v) ? Number(v) : v === 'true' ? true : v);
  }
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
    );
    next();
  });
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, version: VERSION });
  });

  const server = http.createServer(app);
  const io = new Server(server, { serveClient: false, maxHttpBufferSize: 64 * 1024, pingInterval: 20_000, pingTimeout: 25_000 });
  const games = new GameManager(store, io);

  app.use('/api', createApi({ store, sessions, games, version: VERSION }));

  // The single-page app (built by Vite).
  const indexHtml = path.join(opts.staticDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(
      express.static(opts.staticDir, {
        index: false,
        setHeaders(res, file) {
          if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          else res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get('/{*path}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else {
    app.get('/', (_req, res) => {
      res.type('text').send('Barschen API is running. Build the client with "npm run build" (or use "npm run dev").');
    });
  }

  io.use((socket, next) => {
    const user = sessions.fromCookieHeader(socket.request.headers.cookie);
    if (!user) {
      next(new Error('notLoggedIn'));
      return;
    }
    socket.data.user = { id: user.id };
    next();
  });
  io.on('connection', (socket) => games.attach(socket));

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        port,
        close: () =>
          new Promise<void>((done) => {
            games.shutdown();
            io.close();
            server.close(() => {
              store.close();
              done();
            });
            server.closeAllConnections?.();
          }),
      });
    });
  });
}
