import { WS_AUTH_PREFIX, WS_PATH, WS_SUBPROTOCOL, parseServerEvent, type ServerEvent } from '@lele/shared';

export type SocketStatus = 'connecting' | 'online' | 'offline' | 'unauthorized';

/**
 * WebSocket with automatic reconnect (1 s doubling to 15 s). The token rides in the subprotocol list because
 * browsers cannot set headers on WebSockets. Consumers refetch state after each (re)connect.
 */
export class LiveSocket {
  private ws: WebSocket | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pinger: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(
    private readonly token: string,
    private readonly onEvent: (e: ServerEvent) => void,
    private readonly onStatus: (s: SocketStatus) => void,
  ) {}

  start(): void {
    this.stopped = false;
    this.open();
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onVisible);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.pinger) clearInterval(this.pinger);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onVisible);
    this.ws?.close();
    this.ws = null;
  }

  /** Safari freezes background tabs; reconnect immediately when the page comes back. */
  private onVisible = () => {
    if (document.visibilityState === 'visible' && (!this.ws || this.ws.readyState > WebSocket.OPEN)) {
      this.retry = 0;
      if (this.timer) clearTimeout(this.timer);
      this.open();
    }
  };

  private url(): string {
    const { protocol, hostname, port, host } = window.location;
    const scheme = protocol === 'https:' ? 'wss' : 'ws';
    // `next dev` (port 3000) does not proxy WebSockets; talk to the server directly.
    if (port === '3000') return `${scheme}://${hostname}:8765${WS_PATH}`;
    return `${scheme}://${host}${WS_PATH}`;
  }

  private open(): void {
    if (this.stopped) return;
    this.onStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url(), [WS_SUBPROTOCOL, WS_AUTH_PREFIX + this.token]);
    } catch {
      this.schedule();
      return;
    }
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.retry = 0;
      this.onStatus('online');
      if (this.pinger) clearInterval(this.pinger);
      this.pinger = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', at: Date.now() }));
      }, 20_000);
    };
    ws.onmessage = (m) => {
      const e = parseServerEvent(String(m.data));
      if (e) this.onEvent(e);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pinger) clearInterval(this.pinger);
      if (ev.code === 4001) {
        this.onStatus('unauthorized');
        return;
      }
      // A handshake that fails before opening is how a 401 shows up in browsers; let the REST layer decide.
      this.onStatus('offline');
      if (!opened) this.retry++;
      this.schedule();
    };
  }

  private schedule(): void {
    if (this.stopped) return;
    const delay = Math.min(15_000, 1000 * 2 ** Math.min(this.retry, 4));
    this.retry++;
    this.timer = setTimeout(() => this.open(), delay);
  }
}
