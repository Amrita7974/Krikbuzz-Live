import { WS_CONFIG, WS_EVENT_TYPES } from "@/constants";
import type {
  ConnectionStatus,
  WsBallEvent,
  WsServerEvent,
  WsServerEventType,
} from "@/types";
import { env } from "./env";

type EventListener<T extends WsServerEvent = WsServerEvent> = (event: T) => void;
type StatusListener = (status: ConnectionStatus) => void;

export interface MatchWebSocketOptions {
  matchId: string;
  since?: number;
  baseUrl?: string;
}

export function buildWebSocketUrl(
  baseUrl: string,
  matchId: string,
  since: number
): string {
  const safeSince = Number.isSafeInteger(since) && since >= 0 ? since : 0;
  const parsed = new URL(baseUrl);
  parsed.searchParams.set("matchId", matchId);
  parsed.searchParams.set("since", String(safeSince));
  return parsed.toString();
}

export function computeReconnectDelay(
  attempt: number,
  baseDelayMs = WS_CONFIG.BASE_RECONNECT_DELAY_MS,
  maxDelayMs = WS_CONFIG.MAX_RECONNECT_DELAY_MS
): number {
  const safeAttempt = Math.max(0, attempt);
  return Math.min(baseDelayMs * Math.pow(2, safeAttempt), maxDelayMs);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseWsMessage(raw: string): WsServerEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || typeof parsed.type !== "string") {
    return null;
  }

  switch (parsed.type) {
    case WS_EVENT_TYPES.CONNECTION_ACK: {
      if (
        typeof parsed.matchId !== "string" ||
        typeof parsed.since !== "number" ||
        !Number.isSafeInteger(parsed.since) ||
        parsed.since < 0 ||
        typeof parsed.connectedAt !== "string"
      ) {
        return null;
      }
      return parsed as unknown as WsServerEvent;
    }

    case WS_EVENT_TYPES.BALL: {
      if (
        typeof parsed.matchId !== "string" ||
        typeof parsed.seq !== "number" ||
        !Number.isSafeInteger(parsed.seq) ||
        parsed.seq < 0 ||
        typeof parsed.inningsNumber !== "number" ||
        typeof parsed.overNumber !== "number" ||
        typeof parsed.ballNumber !== "number" ||
        typeof parsed.batter !== "string" ||
        typeof parsed.bowler !== "string" ||
        typeof parsed.runs !== "number" ||
        typeof parsed.extraRuns !== "number" ||
        typeof parsed.wickets !== "number" ||
        typeof parsed.deliveryType !== "string" ||
        typeof parsed.isLegal !== "boolean" ||
        typeof parsed.timestamp !== "string"
      ) {
        return null;
      }
      return parsed as unknown as WsBallEvent;
    }

    case WS_EVENT_TYPES.LEADERBOARD: {
      if (
        typeof parsed.matchId !== "string" ||
        !Array.isArray(parsed.entries)
      ) {
        return null;
      }
      return parsed as unknown as WsServerEvent;
    }

    case WS_EVENT_TYPES.CHAT: {
      if (typeof parsed.matchId !== "string" || !isRecord(parsed.message)) {
        return null;
      }
      return parsed as unknown as WsServerEvent;
    }

    case WS_EVENT_TYPES.COMMENTARY: {
      if (
        typeof parsed.matchId !== "string" ||
        !isRecord(parsed.commentary) ||
        typeof parsed.commentary.seq !== "number" ||
        typeof parsed.commentary.text !== "string"
      ) {
        return null;
      }
      return parsed as unknown as WsServerEvent;
    }

    case WS_EVENT_TYPES.SUMMARY: {
      if (
        typeof parsed.matchId !== "string" ||
        !isRecord(parsed.summary) ||
        typeof parsed.summary.inningsId !== "string"
      ) {
        return null;
      }
      return parsed as unknown as WsServerEvent;
    }

    case WS_EVENT_TYPES.ERROR: {
      if (
        typeof parsed.code !== "string" ||
        typeof parsed.message !== "string"
      ) {
        return null;
      }
      return parsed as unknown as WsServerEvent;
    }

    default:
      return null;
  }
}

export class BallSequenceTracker {
  private lastSeq = 0;
  private readonly seenSeqs = new Set<number>();

  constructor(initialSince = 0) {
    this.lastSeq = Number.isSafeInteger(initialSince) && initialSince >= 0 ? initialSince : 0;
  }

  getLastSeq(): number {
    return this.lastSeq;
  }

  reset(initialSince = 0): void {
    this.lastSeq = Number.isSafeInteger(initialSince) && initialSince >= 0 ? initialSince : 0;
    this.seenSeqs.clear();
  }

  accept(seq: number): boolean {
    if (!Number.isSafeInteger(seq) || seq < 0) return false;
    if (seq <= this.lastSeq || this.seenSeqs.has(seq)) {
      return false;
    }
    this.seenSeqs.add(seq);
    this.lastSeq = seq;
    return true;
  }
}

export class MatchWebSocketClient {
  private socket: WebSocket | null = null;
  private status: ConnectionStatus = "idle";
  private matchId: string | null = null;
  private baseUrl: string = env.wsUrl;
  private manualClose = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly seqTracker = new BallSequenceTracker(0);
  private readonly statusListeners = new Set<StatusListener>();
  private readonly eventListeners = new Map<
    WsServerEventType,
    Set<EventListener>
  >();

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getLastSeq(): number {
    return this.seqTracker.getLastSeq();
  }

  updateSince(seq: number): void {
    if (Number.isSafeInteger(seq) && seq > this.seqTracker.getLastSeq()) {
      this.seqTracker.reset(seq);
    }
  }

  getMatchId(): string | null {
    return this.matchId;
  }

  onStatusChange(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  on<K extends WsServerEventType>(
    type: K,
    listener: EventListener<Extract<WsServerEvent, { type: K }>>
  ): () => void {
    let set = this.eventListeners.get(type);
    if (!set) {
      set = new Set();
      this.eventListeners.set(type, set);
    }
    const wrapped = listener as EventListener;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  connect(options: MatchWebSocketOptions): void {
    if (typeof window === "undefined") return;

    const nextBaseUrl = options.baseUrl ?? env.wsUrl;
    const isSameMatch =
      this.matchId === options.matchId && this.baseUrl === nextBaseUrl;

    if (
      isSameMatch &&
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.clearReconnectTimer();

    if (!isSameMatch) {
      this.seqTracker.reset(options.since ?? 0);
    } else if (
      typeof options.since === "number" &&
      options.since > this.seqTracker.getLastSeq()
    ) {
      this.seqTracker.reset(options.since);
    }

    this.matchId = options.matchId;
    this.baseUrl = nextBaseUrl;
    this.manualClose = false;

    this.openSocket(this.reconnectAttempts > 0);
  }

  disconnect(): void {
    this.manualClose = true;
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;

    if (this.socket) {
      const current = this.socket;
      this.socket = null;
      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      current.onclose = null;
      if (
        current.readyState === WebSocket.OPEN ||
        current.readyState === WebSocket.CONNECTING
      ) {
        current.close();
      }
    }

    this.setStatus("disconnected");
  }

  private openSocket(isReconnect: boolean): void {
    if (!this.matchId) return;

    if (this.socket) {
      const stale = this.socket;
      this.socket = null;
      stale.onopen = null;
      stale.onmessage = null;
      stale.onerror = null;
      stale.onclose = null;
      stale.close();
    }

    const url = buildWebSocketUrl(
      this.baseUrl,
      this.matchId,
      this.seqTracker.getLastSeq()
    );

    this.setStatus(isReconnect ? "reconnecting" : "connecting");

    const ws = new WebSocket(url);
    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws) return;
      this.reconnectAttempts = 0;
      this.setStatus("connected");
    };

    ws.onmessage = (messageEvent) => {
      if (this.socket !== ws || typeof messageEvent.data !== "string") return;
      const event = parseWsMessage(messageEvent.data);
      if (!event) return;

      if (event.type === WS_EVENT_TYPES.BALL) {
        if (!this.seqTracker.accept(event.seq)) {
          return;
        }
      }

      this.emit(event);
    };

    ws.onerror = () => {
      if (this.socket !== ws) return;
      this.setStatus("error");
    };

    ws.onclose = (closeEvent) => {
      if (this.socket !== ws) return;
      this.socket = null;

      if (
        this.manualClose ||
        closeEvent.code === WS_CONFIG.POLICY_VIOLATION_CLOSE_CODE
      ) {
        this.setStatus("disconnected");
        return;
      }

      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= WS_CONFIG.MAX_RECONNECT_ATTEMPTS) {
      this.setStatus("disconnected");
      return;
    }

    const delay = computeReconnectDelay(this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.setStatus("reconnecting");

    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualClose || !this.matchId) return;
      this.openSocket(true);
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setStatus(nextStatus: ConnectionStatus): void {
    if (this.status === nextStatus) return;
    this.status = nextStatus;
    for (const listener of this.statusListeners) {
      listener(nextStatus);
    }
  }

  private emit(event: WsServerEvent): void {
    const listeners = this.eventListeners.get(event.type);
    if (!listeners) return;
    for (const listener of listeners) {
      listener(event);
    }
  }
}

let socketClientInstance: MatchWebSocketClient | null = null;

export function getSocket(): MatchWebSocketClient {
  if (!socketClientInstance) {
    socketClientInstance = new MatchWebSocketClient();
  }
  return socketClientInstance;
}

export function connectSocket(
  options: MatchWebSocketOptions
): MatchWebSocketClient {
  const client = getSocket();
  client.connect(options);
  return client;
}

export function disconnectSocket(): void {
  if (socketClientInstance) {
    socketClientInstance.disconnect();
  }
}
