import { createApp } from './app.js';
import { loadConfig } from './config.js';

async function main() {
  const config = loadConfig();
  const instance = await createApp(config);

  instance.httpServer.listen(config.port, '0.0.0.0', () => {
    console.log(
      [
        '',
        '==============================================',
        '  Krikbuzz Live Server is UP',
        `  URL:        http://localhost:${config.port}`,
        `  WebSocket:  ws://localhost:${config.port}/ws?matchId=demo`,
        `  Store:      ${instance.store.kind}`,
        `  Pub/Sub:    ${instance.pubsub.kind}`,
        `  AI:         ${instance.llm.activeProvider}`,
        `  Simulator:  ${config.simulatorEnabled ? `ON (${config.simulatorIntervalMs}ms)` : 'OFF'}`,
        '==============================================',
        '',
      ].join('\n')
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`\n[server] Received ${signal}, shutting down gracefully...`);
    await instance.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
