// Mesh de texto LNX1: dedup por (origem, seq), TTL de relay e store-and-forward.
// A lógica é pura/testável; o transporte atual tem 1 peer, então o relay só
// ganha efeito real com múltiplos enlaces (documentado no README).
import { FrameType, decodeFrame, encodeFrame, type LnxFrame } from './lnx1';

export interface RelayEnvelope {
  origin: string;
  sequence: number;
  ttl: number;
  /** Frame interno completo (header+payload), base64. */
  inner: string;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function encodeRelay(sequence: number, envelope: RelayEnvelope): Uint8Array {
  return encodeFrame({
    type: FrameType.Relay,
    flags: 0,
    ttl: envelope.ttl,
    streamId: 1,
    sequence,
    payload: new TextEncoder().encode(JSON.stringify(envelope)),
  });
}

export function decodeRelay(frame: LnxFrame): RelayEnvelope {
  if (frame.type !== FrameType.Relay) throw new Error('Frame não é do tipo RELAY');
  const parsed = JSON.parse(new TextDecoder().decode(frame.payload)) as RelayEnvelope;
  if (typeof parsed.origin !== 'string' || typeof parsed.inner !== 'string') {
    throw new Error('Envelope de relay inválido');
  }
  return parsed;
}

/** Cache de dedup com teto de entradas (FIFO). */
export class DedupCache {
  private readonly seen = new Set<string>();
  private readonly order: string[] = [];

  constructor(private readonly capacity = 1024) {}

  /** Retorna true se já visto; senão registra e retorna false. */
  checkAndMark(origin: string, sequence: number): boolean {
    const key = `${origin}:${sequence}`;
    if (this.seen.has(key)) return true;
    this.seen.add(key);
    this.order.push(key);
    if (this.order.length > this.capacity) {
      const evicted = this.order.shift();
      if (evicted) this.seen.delete(evicted);
    }
    return false;
  }
}

export type RelayDecision =
  | { action: 'deliver'; inner: LnxFrame }
  | { action: 'forward'; envelope: RelayEnvelope }
  | { action: 'drop'; reason: 'duplicate' | 'ttl-expired' | 'own-message' };

export class MeshRouter {
  private readonly dedup = new DedupCache();

  constructor(private readonly localNodeId: string) {}

  /** Decide o destino de um envelope recebido. */
  route(envelope: RelayEnvelope): RelayDecision {
    if (envelope.origin === this.localNodeId) return { action: 'drop', reason: 'own-message' };
    if (this.dedup.checkAndMark(envelope.origin, envelope.sequence)) {
      return { action: 'drop', reason: 'duplicate' };
    }
    const inner = decodeFrame(fromBase64(envelope.inner));
    if (envelope.ttl <= 1) return { action: 'deliver', inner };
    return { action: 'forward', envelope: { ...envelope, ttl: envelope.ttl - 1 } };
  }

  /** Cria envelope para originar uma mensagem mesh a partir de um frame interno. */
  originate(innerFrame: Uint8Array, sequence: number, ttl = 4): RelayEnvelope {
    this.dedup.checkAndMark(this.localNodeId, sequence);
    return { origin: this.localNodeId, sequence, ttl, inner: toBase64(innerFrame) };
  }
}

/** Fila store-and-forward: guarda frames enquanto desconectado, com teto e expiração. */
export class StoreForwardQueue {
  private items: { frame: Uint8Array; queuedAt: number }[] = [];

  constructor(
    private readonly capacity = 100,
    private readonly maxAgeMs = 10 * 60_000,
  ) {}

  enqueue(frame: Uint8Array, now = Date.now()): boolean {
    if (this.items.length >= this.capacity) return false;
    this.items.push({ frame, queuedAt: now });
    return true;
  }

  /** Remove e retorna os frames ainda válidos, em ordem. */
  drain(now = Date.now()): Uint8Array[] {
    const valid = this.items.filter((item) => now - item.queuedAt <= this.maxAgeMs);
    this.items = [];
    return valid.map((item) => item.frame);
  }

  get size(): number {
    return this.items.length;
  }
}

/** Comparação wrap-aware de seq u16: true se `a` é mais novo que `b`. */
export function isSequenceNewer(a: number, b: number): boolean {
  const diff = (a - b) & 0xffff;
  return diff !== 0 && diff < 0x8000;
}
