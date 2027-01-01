// Sessão LUPNEX sobre frames LNX1: handshake Noise XX via CTRL, texto e
// controle cifrados (flag ENCRYPTED) e mesh store-and-forward.
// Segurança: SEM downgrade — texto/controle só trafegam com sessão Noise
// estabelecida E SAS confirmado pelo usuário nos dois aparelhos. Antes disso,
// texto local fica em fila persistível e frames recebidos ficam retidos.
import { NoiseXXHandshake, type NoiseTransport, type RandomBytes } from '../crypto/noise';
import { FrameFlags, FrameType, decodeFrame, encodeFrame, type LnxFrame } from '../protocol/lnx1';
import { decodeControl, encodeControl, type ControlMessage } from '../protocol/control';
import { MeshRouter, decodeRelay, encodeRelay, fromBase64, toBase64 } from '../protocol/mesh';

export interface SessionEvents {
  onText(body: string): void;
  onControl(message: ControlMessage): void;
  onSecure(sasCode: string): void;
  onError(message: string): void;
}

export interface SessionOptions {
  /** Segredo estático Noise persistente (SecureStore/Keychain). */
  staticSecret?: Uint8Array;
  /** Textos aguardando sessão segura, restaurados do disco. */
  restoredPendingTexts?: string[];
  /** Chamado sempre que a fila offline muda (persistir em disco). */
  onPendingChange?: (pendingTexts: string[]) => void;
}

const MAX_PENDING = 100;

export class LupnexSession {
  private sequence = 0;
  private handshake: NoiseXXHandshake | null = null;
  private transport: NoiseTransport | null = null;
  private sasConfirmed = false;
  private readonly mesh: MeshRouter;
  private pendingTexts: string[] = [];
  private heldInbound: LnxFrame[] = [];
  private connected = false;

  constructor(
    nodeId: string,
    private readonly sendFrameBytes: (frame: Uint8Array) => void,
    private readonly events: SessionEvents,
    private readonly random?: RandomBytes,
    private readonly options: SessionOptions = {},
  ) {
    this.mesh = new MeshRouter(nodeId);
    this.pendingTexts = (options.restoredPendingTexts ?? []).slice(0, MAX_PENDING);
  }

  /** Handshake Noise concluído (ainda falta confirmar o SAS). */
  get isSecure(): boolean {
    return this.transport !== null;
  }

  /** Pronto para conversar: cifrado + SAS confirmado pelo usuário. */
  get isReady(): boolean {
    return this.transport !== null && this.sasConfirmed;
  }

  get sasCode(): string | null {
    return this.transport?.sasCode ?? null;
  }

  get remoteStaticKey(): Uint8Array | null {
    return this.transport?.remoteStaticKey ?? null;
  }

  /** Chaves de áudio para o módulo nativo (só após SAS confirmado). */
  get audioKeys(): { sendKey: Uint8Array; receiveKey: Uint8Array } | null {
    if (!this.isReady || !this.transport) return null;
    return { sendKey: this.transport.audioSendKey, receiveKey: this.transport.audioReceiveKey };
  }

  get pendingCount(): number {
    return this.pendingTexts.length;
  }

  /** Usuário conferiu o SAS nos dois aparelhos: libera conversa e filas. */
  confirmSas() {
    if (!this.transport) throw new Error('SAS sem sessão Noise');
    this.sasConfirmed = true;
    const held = this.heldInbound;
    this.heldInbound = [];
    for (const frame of held) this.handleFrame(frame);
    const pending = this.pendingTexts;
    this.pendingTexts = [];
    this.options.onPendingChange?.([]);
    for (const text of pending) this.sendTextNow(text);
  }

  /** Quem conecta inicia o Noise; quem aguarda responde ao passo 1. */
  startHandshake() {
    this.handshake = new NoiseXXHandshake(true, this.random, this.options.staticSecret);
    this.dispatchControl({
      kind: 'noise-handshake',
      step: 1,
      data: toBase64(this.handshake.writeMessage()),
    });
  }

  setConnected(connected: boolean) {
    this.connected = connected;
    if (!connected) {
      this.handshake = null;
      this.transport = null;
      this.sasConfirmed = false;
      this.heldInbound = [];
    }
  }

  private nextSeq(): number {
    const seq = this.sequence;
    this.sequence = (this.sequence + 1) & 0xffff;
    return seq;
  }

  private dispatchControl(message: ControlMessage) {
    // Só o handshake Noise viaja em claro; é ele que estabelece a cifra.
    this.sendFrameBytes(encodeControl(this.nextSeq(), message));
  }

  /** Controle autenticado: cifrado dentro do Noise, exige SAS confirmado. */
  sendControl(message: ControlMessage) {
    if (message.kind === 'noise-handshake') {
      this.dispatchControl(message);
      return;
    }
    if (!this.isReady || !this.transport) {
      throw new Error('Controle bloqueado: sessão não segura ou SAS não confirmado');
    }
    const plain = new TextEncoder().encode(JSON.stringify(message));
    this.sendFrameBytes(encodeFrame({
      type: FrameType.Control,
      flags: FrameFlags.Encrypted,
      ttl: 1,
      streamId: 0,
      sequence: this.nextSeq(),
      payload: this.transport.encrypt(plain),
    }));
  }

  /** Texto: cifrado se pronto; senão fila offline persistível. Nunca texto puro. */
  sendText(text: string) {
    if (this.isReady && this.connected) {
      this.sendTextNow(text);
      return;
    }
    if (this.pendingTexts.length >= MAX_PENDING) {
      throw new Error('Fila offline cheia (100 mensagens)');
    }
    this.pendingTexts.push(text);
    this.options.onPendingChange?.([...this.pendingTexts]);
  }

  private sendTextNow(text: string) {
    if (!this.transport) throw new Error('Texto sem sessão Noise');
    const ciphertext = this.transport.encrypt(new TextEncoder().encode(text));
    this.sendFrameBytes(encodeFrame({
      type: FrameType.Text,
      flags: FrameFlags.Encrypted,
      ttl: 1,
      streamId: 1,
      sequence: this.nextSeq(),
      payload: ciphertext,
    }));
  }

  /** Mesh: envelope relay com frame interno cifrado; exige sessão pronta. */
  sendMeshText(text: string, ttl = 4) {
    if (!this.isReady || !this.transport) {
      throw new Error('Mesh bloqueado: sessão não segura ou SAS não confirmado');
    }
    const inner = encodeFrame({
      type: FrameType.Text,
      flags: FrameFlags.Encrypted,
      ttl: 1,
      streamId: 1,
      sequence: this.nextSeq(),
      payload: this.transport.encrypt(new TextEncoder().encode(text)),
    });
    const envelope = this.mesh.originate(inner, this.nextSeq(), ttl);
    this.sendFrameBytes(encodeRelay(this.nextSeq(), envelope));
  }

  /** Entrada: frame LNX1 completo vindo do transporte nativo. */
  handleFrameBytes(frameBytes: Uint8Array) {
    let frame: LnxFrame;
    try {
      frame = decodeFrame(frameBytes);
    } catch (error) {
      this.events.onError(error instanceof Error ? error.message : 'Frame inválido');
      return;
    }
    this.handleFrame(frame);
  }

  handleFrame(frame: LnxFrame) {
    try {
      if (frame.type === FrameType.Text) {
        if (!(frame.flags & FrameFlags.Encrypted)) {
          throw new Error('Texto puro recusado (downgrade bloqueado)');
        }
        if (!this.transport) throw new Error('Texto cifrado sem sessão Noise');
        if (!this.sasConfirmed) {
          this.heldInbound.push(frame);
          return;
        }
        const plain = this.transport.decrypt(frame.payload);
        this.events.onText(new TextDecoder('utf-8', { fatal: true }).decode(plain));
        return;
      }
      if (frame.type === FrameType.Control) {
        if (frame.flags & FrameFlags.Encrypted) {
          if (!this.transport) throw new Error('Controle cifrado sem sessão Noise');
          if (!this.sasConfirmed) {
            this.heldInbound.push(frame);
            return;
          }
          const plain = this.transport.decrypt(frame.payload);
          const message = decodeControl({ ...frame, flags: 0, payload: plain });
          if (message.kind === 'noise-handshake') {
            throw new Error('Handshake dentro de controle cifrado é inválido');
          }
          this.events.onControl(message);
          return;
        }
        const message = decodeControl(frame);
        if (message.kind !== 'noise-handshake') {
          throw new Error('Controle em claro recusado (downgrade bloqueado)');
        }
        this.handleHandshake(message);
        return;
      }
      if (frame.type === FrameType.Relay) {
        const decision = this.mesh.route(decodeRelay(frame));
        if (decision.action === 'deliver') this.handleFrame(decision.inner);
        else if (decision.action === 'forward') {
          this.sendFrameBytes(encodeRelay(this.nextSeq(), decision.envelope));
          const inner = decodeFrame(fromBase64(decision.envelope.inner));
          this.handleFrame(inner);
        }
        return;
      }
      // AUDIO nunca chega aqui (nativo); ACK e demais são ignorados por ora.
    } catch (error) {
      this.events.onError(error instanceof Error ? error.message : 'Falha ao processar frame');
    }
  }

  private handleHandshake(message: Extract<ControlMessage, { kind: 'noise-handshake' }>) {
    const data = fromBase64(message.data);
    if (message.step === 1) {
      this.handshake = new NoiseXXHandshake(false, this.random, this.options.staticSecret);
      this.handshake.readMessage(data);
      this.dispatchControl({
        kind: 'noise-handshake', step: 2,
        data: toBase64(this.handshake.writeMessage()),
      });
      return;
    }
    if (!this.handshake) throw new Error('Handshake Noise sem estado');
    this.handshake.readMessage(data);
    if (message.step === 2) {
      this.dispatchControl({
        kind: 'noise-handshake', step: 3,
        data: toBase64(this.handshake.writeMessage()),
      });
    }
    if (this.handshake.done) {
      this.transport = this.handshake.finish();
      this.handshake = null;
      this.sasConfirmed = false;
      this.events.onSecure(this.transport.sasCode);
    }
  }
}
