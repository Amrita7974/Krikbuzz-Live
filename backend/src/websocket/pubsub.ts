import type { WsServerEvent } from "./protocol";

export type MatchEventHandler = (event: WsServerEvent) => void;

export interface MatchEventPublisher {
  publish(matchId: string, event: WsServerEvent): Promise<void>;
}

export interface MatchEventSubscriber {
  subscribe(matchId: string, handler: MatchEventHandler): () => void;
}

/**
 * Pub/Sub abstraction separating match simulation from WebSocket transport.
 * Swap InMemoryMatchEventBus for a Redis pub/sub implementation (using separate
 * publisher and subscriber connections) to enable horizontal scaling.
 */
export interface MatchEventBus
  extends MatchEventPublisher,
    MatchEventSubscriber {
  close(): Promise<void>;
}

/**
 * Single-instance in-memory event bus.
 * IMPORTANT: Does NOT fan out events across multiple backend processes.
 */
export class InMemoryMatchEventBus implements MatchEventBus {
  private readonly channels = new Map<string, Set<MatchEventHandler>>();

  async publish(matchId: string, event: WsServerEvent): Promise<void> {
    const handlers = this.channels.get(matchId);
    if (!handlers || handlers.size === 0) return;

    for (const handler of [...handlers]) {
      try {
        handler(event);
      } catch (error) {
        console.error("[WS PUBSUB] Subscriber error:", error);
      }
    }
  }

  subscribe(matchId: string, handler: MatchEventHandler): () => void {
    let handlers = this.channels.get(matchId);
    if (!handlers) {
      handlers = new Set();
      this.channels.set(matchId, handlers);
    }
    handlers.add(handler);

    return () => {
      const current = this.channels.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.channels.delete(matchId);
      }
    };
  }

  async close(): Promise<void> {
    this.channels.clear();
  }
}

export const defaultMatchEventBus: MatchEventBus = new InMemoryMatchEventBus();
