import { buildApp } from './app.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const app = await buildApp({ config });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down control-plane gracefully');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ error: (err as Error).message }, 'graceful shutdown failed');
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ port: config.port, host: '0.0.0.0' });
  } catch (err) {
    app.log.error({ error: (err as Error).message }, 'failed to start control-plane');
    await app.close().catch(() => undefined);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  // Startup configuration errors never include secret values.
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[control-plane] startup failed: ${message}`);
  process.exit(1);
});
