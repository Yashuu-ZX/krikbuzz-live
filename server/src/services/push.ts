import webpush from 'web-push';
import type { BallEvent } from '@krikbuzz/shared';
import type { AppConfig } from '../config.js';
import type { Store } from '../db/store.js';

export class WicketPushService {
  private enabled = false;

  constructor(
    private config: AppConfig,
    private store: Store
  ) {
    if (config.vapidPublicKey && config.vapidPrivateKey) {
      try {
        webpush.setVapidDetails(
          config.vapidSubject,
          config.vapidPublicKey,
          config.vapidPrivateKey
        );
        this.enabled = true;
      } catch (err) {
        console.warn('[push] Invalid VAPID keys; web-push disabled:', (err as Error).message);
      }
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get publicKey(): string | null {
    return this.enabled ? this.config.vapidPublicKey : null;
  }

  async notifyWicket(ball: BallEvent): Promise<void> {
    if (!this.enabled || !ball.isWicket) return;

    const subs = await this.store.listPushSubscriptions(ball.matchId);
    if (subs.length === 0) return;

    const outPlayer = ball.playerOut ?? ball.batter;
    const payload = JSON.stringify({
      title: `WICKET! ${ball.battingTeam} lose ${outPlayer}`,
      body: `${ball.bowler} strikes (${ball.wicketType ?? 'out'}) at ${ball.over - 1}.${ball.ballInOver}`,
      tag: `wicket-${ball.matchId}-${ball.seq}`,
      matchId: ball.matchId,
      seq: ball.seq,
    });

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload
          );
        } catch (err: unknown) {
          const code = (err as { statusCode?: number })?.statusCode;
          if (code === 404 || code === 410) {
            await this.store.deletePushSubscription(sub.endpoint);
          }
        }
      })
    );
  }
}
