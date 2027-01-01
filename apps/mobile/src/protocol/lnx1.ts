// Framing LNX1 em TypeScript — espelho do codec Rust (crates/lupnex-protocol)
// e do Kotlin (apps/android/.../LnxFrameCodec.kt). Header fixo de 8 bytes:
// [ver|type][flags][ttl][stream_id][seq u16 LE][len u16 LE][payload]

export const PROTOCOL_VERSION = 1;
export const HEADER_LEN = 8;
/** Limite local do MVP (igual ao shell Kotlin). O campo len aceita até 65535. */
export const MAX_PAYLOAD_LEN = 16 * 1024;

export const FrameType = {
  Text: 1,
  Audio: 2,
  Control: 3,
  Ack: 4,
  Relay: 5,
} as const;
export type FrameTypeValue = (typeof FrameType)[keyof typeof FrameType];

export const FrameFlags = {
  Encrypted: 1 << 0,
  NeedsAck: 1 << 1,
  LastFragment: 1 << 2,
  Priority: 1 << 3,
  /** Primeiro frame AUDIO de um burst: receptor reseta o decoder ADPCM. */
  BurstStart: 1 << 4,
} as const;

export interface LnxFrame {
  type: FrameTypeValue;
  flags: number;
  ttl: number;
  streamId: number;
  sequence: number;
  payload: Uint8Array;
}

const KNOWN_TYPES = new Set<number>(Object.values(FrameType));

export function encodeFrame(frame: LnxFrame): Uint8Array {
  if (!KNOWN_TYPES.has(frame.type)) throw new Error(`Tipo de frame desconhecido: ${frame.type}`);
  if (frame.payload.length > MAX_PAYLOAD_LEN) {
    throw new Error(`Payload excede limite: ${frame.payload.length} bytes`);
  }
  const out = new Uint8Array(HEADER_LEN + frame.payload.length);
  out[0] = (PROTOCOL_VERSION << 4) | (frame.type & 0x0f);
  out[1] = frame.flags & 0xff;
  out[2] = frame.ttl & 0xff;
  out[3] = frame.streamId & 0xff;
  const seq = frame.sequence & 0xffff;
  out[4] = seq & 0xff;
  out[5] = (seq >> 8) & 0xff;
  out[6] = frame.payload.length & 0xff;
  out[7] = (frame.payload.length >> 8) & 0xff;
  out.set(frame.payload, HEADER_LEN);
  return out;
}

export function encodeText(sequence: number, text: string): Uint8Array {
  return encodeFrame({
    type: FrameType.Text,
    flags: 0,
    ttl: 1,
    streamId: 1,
    sequence,
    payload: new TextEncoder().encode(text),
  });
}

export function decodeFrame(bytes: Uint8Array): LnxFrame {
  if (bytes.length < HEADER_LEN) throw new Error(`Header truncado: ${bytes.length} bytes recebidos`);
  const version = bytes[0] >> 4;
  if (version !== PROTOCOL_VERSION) throw new Error(`Versão LNX1 não suportada: ${version}`);
  const type = bytes[0] & 0x0f;
  if (!KNOWN_TYPES.has(type)) throw new Error(`Tipo de frame desconhecido: ${type}`);
  const sequence = bytes[4] | (bytes[5] << 8);
  const payloadLen = bytes[6] | (bytes[7] << 8);
  if (payloadLen > MAX_PAYLOAD_LEN) throw new Error(`Payload excede limite: ${payloadLen} bytes`);
  const expected = HEADER_LEN + payloadLen;
  if (bytes.length !== expected) {
    throw new Error(`Tamanho anunciado ${expected} difere do tamanho recebido ${bytes.length}`);
  }
  return {
    type: type as FrameTypeValue,
    flags: bytes[1],
    ttl: bytes[2],
    streamId: bytes[3],
    sequence,
    payload: bytes.slice(HEADER_LEN),
  };
}

export function decodeTextBody(frame: LnxFrame): string {
  if (frame.type !== FrameType.Text) throw new Error('Frame não é do tipo TEXT');
  return new TextDecoder('utf-8', { fatal: true }).decode(frame.payload);
}
