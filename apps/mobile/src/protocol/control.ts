// Mensagens de controle LNX1 (frame CTRL, stream 0), payload JSON UTF-8.
// Floor control do PTT e sinalização de chamada full-duplex.
import { FrameType, encodeFrame, type LnxFrame } from './lnx1';

export type ControlMessage =
  | { kind: 'floor-request'; nodeId: string; at: number }
  | { kind: 'floor-grant'; nodeId: string }
  | { kind: 'floor-denied'; nodeId: string; holder: string }
  | { kind: 'floor-release'; nodeId: string }
  | { kind: 'call-invite'; nodeId: string }
  | { kind: 'call-accept'; nodeId: string }
  | { kind: 'call-decline'; nodeId: string }
  | { kind: 'call-end'; nodeId: string }
  | { kind: 'noise-handshake'; step: 1 | 2 | 3; data: string }
  | { kind: 'ack'; sequence: number };

const KINDS = new Set([
  'floor-request', 'floor-grant', 'floor-denied', 'floor-release',
  'call-invite', 'call-accept', 'call-decline', 'call-end',
  'noise-handshake', 'ack',
]);

export function encodeControl(sequence: number, message: ControlMessage): Uint8Array {
  return encodeFrame({
    type: FrameType.Control,
    flags: 0,
    ttl: 1,
    streamId: 0,
    sequence,
    payload: new TextEncoder().encode(JSON.stringify(message)),
  });
}

export function decodeControl(frame: LnxFrame): ControlMessage {
  if (frame.type !== FrameType.Control) throw new Error('Frame não é do tipo CTRL');
  const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(frame.payload));
  if (typeof parsed !== 'object' || parsed === null) throw new Error('Controle inválido');
  const kind = (parsed as { kind?: unknown }).kind;
  if (typeof kind !== 'string' || !KINDS.has(kind)) throw new Error(`Controle desconhecido: ${String(kind)}`);
  return parsed as ControlMessage;
}

/** Burst máximo de PTT: 30 s (espelho do teto nativo no LupnexAudioEngine). */
export const MAX_PTT_BURST_MS = 30_000;

/**
 * Árbitro de floor para PTT half-duplex: um falante por vez, burst máximo e
 * desempate determinístico por (timestamp, nodeId) quando os dois pedem juntos.
 *
 * O pedido local é otimista (concede a si mesmo se o canal parece livre e o
 * microfone abre sem esperar round-trip); se o peer negar (floor-denied) ou
 * vencer o desempate, quem chama DEVE parar a captura na hora — ver
 * onRemoteDenied e o tratamento em useLupnex.
 */
export class FloorArbiter {
  private holder: string | null = null;
  private grantedAt = 0;

  constructor(
    private readonly localNodeId: string,
    private readonly maxBurstMs = MAX_PTT_BURST_MS,
  ) {}

  get currentHolder(): string | null {
    return this.holder;
  }

  /** Pedido local: concede se livre/expirado; retorna a mensagem a enviar ao peer. */
  requestLocal(now: number): ControlMessage {
    if (this.holder === null || now - this.grantedAt > this.maxBurstMs) {
      this.holder = this.localNodeId;
      this.grantedAt = now;
    }
    return { kind: 'floor-request', nodeId: this.localNodeId, at: now };
  }

  /** Pedido do peer: concede se livre, expirado ou se o peer vence o desempate. */
  onRemoteRequest(message: Extract<ControlMessage, { kind: 'floor-request' }>, now: number): ControlMessage {
    const expired = now - this.grantedAt > this.maxBurstMs;
    const tieBreakPeerWins =
      this.holder === this.localNodeId &&
      (message.at < this.grantedAt ||
        (message.at === this.grantedAt && message.nodeId < this.localNodeId));
    if (this.holder === null || expired || tieBreakPeerWins) {
      this.holder = message.nodeId;
      this.grantedAt = now;
      return { kind: 'floor-grant', nodeId: message.nodeId };
    }
    return { kind: 'floor-denied', nodeId: message.nodeId, holder: this.holder };
  }

  onRemoteGrant(now: number = Date.now()): void {
    this.holder = this.localNodeId;
    this.grantedAt = now;
  }

  /**
   * Peer negou o floor: o canal é dele. Quem chama deve parar a captura
   * imediatamente (o pedido local otimista pode já ter aberto o microfone).
   */
  onRemoteDenied(holder: string, now: number = Date.now()): void {
    this.holder = holder === this.localNodeId ? null : holder;
    this.grantedAt = now;
  }

  /** Burst do holder atual já passou do teto? */
  isExpired(now: number): boolean {
    return this.holder !== null && now - this.grantedAt > this.maxBurstMs;
  }

  /** Ms restantes do burst local (0 se não é o holder ou já expirou). */
  localBurstRemainingMs(now: number): number {
    if (this.holder !== this.localNodeId) return 0;
    return Math.max(0, this.maxBurstMs - (now - this.grantedAt));
  }

  release(nodeId: string): void {
    if (this.holder === nodeId) this.holder = null;
  }

  get localCanSpeak(): boolean {
    return this.holder === this.localNodeId;
  }
}
