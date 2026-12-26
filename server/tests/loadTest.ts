/**
 * Standalone 50-client WebSocket fan-out load verifier.
 * Run against local OR live Render URL:
 *   BASE_URL=https://your-app.onrender.com npm run test:load
 */
import { WebSocket } from 'ws';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_URL = BASE_URL.replace(/^http/i, 'ws');
const CLIENT_COUNT = Number(process.env.CLIENT_COUNT ?? 50);

async function main() {
  console.log(`Connecting ${CLIENT_COUNT} WS clients to ${WS_URL}/ws?matchId=demo ...`);
  const received = new Map<number, number[]>();

  const sockets = await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, idx) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(`${WS_URL}/ws?matchId=demo`);
        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(String(raw)) as { type?: string; seq?: number };
            if (msg.type === 'ball' && typeof msg.seq === 'number') {
              const list = received.get(msg.seq) ?? [];
              list.push(Date.now());
              received.set(msg.seq, list);
            }
          } catch {
            // ignore
          }
        });
        ws.once('open', () => resolve(ws));
        ws.once('error', (err) => reject(new Error(`Client ${idx} error: ${err.message}`)));
      })
    )
  );

  console.log(`All ${sockets.length} clients connected! Waiting up to 10s for a live ball...`);

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    for (const [seq, timestamps] of received.entries()) {
      if (timestamps.length >= CLIENT_COUNT) {
        const spreadMs = Math.max(...timestamps) - Math.min(...timestamps);
        console.log(
          `PASS: seq=${seq} delivered to ${timestamps.length}/${CLIENT_COUNT} clients with spread=${spreadMs}ms (target < 1000ms)`
        );
        sockets.forEach((s) => s.close());
        process.exit(spreadMs < 1000 ? 0 : 1);
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  console.error('TIMEOUT: Did not receive a full 50-client ball broadcast within 10s.');
  for (const [seq, timestamps] of received.entries()) {
    console.log(`  seq=${seq}: ${timestamps.length}/${CLIENT_COUNT}`);
  }
  sockets.forEach((s) => s.close());
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
