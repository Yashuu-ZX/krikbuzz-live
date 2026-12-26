import type { ServerWsMessage } from '@krikbuzz/shared';

export type WsConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

export class MatchWsClient {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private lastSeq: number;

  constructor(
    private matchId: string,
    initialLastSeq: number,
    private onMessage: (msg: ServerWsMessage) => void,
    private onStateChange: (state: WsConnectionState, detail?: string) => void
  ) {
    this.lastSeq = initialLastSeq;
  }

  getLastSeq(): number {
    return this.lastSeq;
  }

  updateLastSeq(seq: number): void {
    if (seq > this.lastSeq) this.lastSeq = seq;
  }

  connect(): void {
    this.closedByUser = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.closedByUser) return;
    if (!navigator.onLine) {
      this.onStateChange('offline', 'Waiting for network');
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(
      this.matchId
    )}&since=${this.lastSeq}`;

    this.onStateChange(
      this.reconnectAttempt === 0 ? 'connecting' : 'reconnecting',
      this.lastSeq > 0 ? `Syncing from #${this.lastSeq}` : undefined
    );

    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.onStateChange('live');
      if (this.pingTimer) window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }));
        }
      }, 20_000);
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ServerWsMessage;
        if (msg.type === 'ball') {
          this.updateLastSeq(msg.seq);
        } else if (msg.type === 'replay_complete') {
          this.updateLastSeq(msg.lastSeq);
        }
        this.onMessage(msg);
      } catch {
        // Ignore malformed frame
      }
    };

    socket.onclose = () => {
      if (this.pingTimer) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.closedByUser) return;
      if (!navigator.onLine) {
        this.onStateChange('offline', 'Offline scorecard active');
        return;
      }
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      socket.close();
    };
  }

  private scheduleReconnect(): void {
    const delay = Math.min(10_000, 500 * 2 ** Math.min(this.reconnectAttempt, 5));
    this.reconnectAttempt += 1;
    this.onStateChange('reconnecting', `Retrying in ${(delay / 1000).toFixed(1)}s`);
    this.reconnectTimer = window.setTimeout(() => this.openSocket(), delay);
  }

  handleOnline(): void {
    if (this.closedByUser) return;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  handleOffline(): void {
    this.onStateChange('offline', 'Offline scorecard active');
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
  }
}
