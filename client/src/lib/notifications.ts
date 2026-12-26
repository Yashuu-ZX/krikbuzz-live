import { api } from './api';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

/** Register service worker and optionally subscribe to backend VAPID Web Push. */
export async function enableWicketNotifications(matchId: string): Promise<{
  ok: boolean;
  mode: 'push' | 'browser' | 'denied' | 'unsupported';
}> {
  if (!isNotificationSupported()) return { ok: false, mode: 'unsupported' };

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, mode: 'denied' };

  // Try full backend Web Push if VAPID keys are configured
  try {
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      const reg = await navigator.serviceWorker.ready;
      const vapid = await api.getVapidPublicKey();
      if (vapid.enabled && vapid.publicKey) {
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapid.publicKey) as BufferSource,
        });
        const json = sub.toJSON();
        if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
          await api.subscribePush({
            endpoint: json.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
            matchId,
          });
          return { ok: true, mode: 'push' };
        }
      }
    }
  } catch {
    // Graceful fallback to live browser Notification API
  }

  return { ok: true, mode: 'browser' };
}

export async function showLocalWicketNotification(title: string, body: string, tag: string): Promise<void> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag,
        });
        return;
      }
    }
    new Notification(title, { body, icon: '/icon.svg', tag });
  } catch {
    // Ignore notification restrictions
  }
}
