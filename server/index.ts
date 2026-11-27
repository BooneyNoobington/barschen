import { config } from './config.ts';
import { VERSION, startServer } from './app.ts';

const server = await startServer({ port: config.port, host: config.host, dataDir: config.dataDir, staticDir: config.staticDir });
console.log(`🎲 Barschen ${VERSION} listening on http://${config.host}:${server.port} (data: ${config.dataDir})`);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, saving games …`);
  setTimeout(() => process.exit(0), 4000).unref();
  await server.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
