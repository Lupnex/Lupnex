import { describe, expect, test } from 'bun:test';
import { decodeFrame, decodeTextBody, encodeFrame, encodeText, FrameType } from './lnx1';

describe('LNX1 framing (paridade Rust/Kotlin)', () => {
  test('round-trip de texto com UTF-8 e seq > 255', () => {
    const encoded = encodeText(513, 'Olá, LUPNEX 👋');
    const decoded = decodeFrame(encoded);
    expect(decoded.type).toBe(FrameType.Text);
    expect(decoded.ttl).toBe(1);
    expect(decoded.streamId).toBe(1);
    expect(decoded.sequence).toBe(513);
    expect(decodeTextBody(decoded)).toBe('Olá, LUPNEX 👋');
  });

  test('vetor de paridade: header de texto seq=1 "oi"', () => {
    // ver=1,type=1 -> 0x11; flags=0; ttl=1; stream=1; seq=1 LE; len=2 LE; "oi"
    expect(Array.from(encodeText(1, 'oi'))).toEqual([0x11, 0, 1, 1, 1, 0, 2, 0, 0x6f, 0x69]);
  });

  test('seq dá wrap em u16', () => {
    expect(decodeFrame(encodeText(0x10000 + 7, 'x')).sequence).toBe(7);
  });

  test('rejeita header truncado', () => {
    expect(() => decodeFrame(new Uint8Array([0, 1, 2]))).toThrow('Header truncado');
  });

  test('rejeita versão desconhecida', () => {
    const bytes = encodeText(1, 'oi');
    bytes[0] = (2 << 4) | 1;
    expect(() => decodeFrame(bytes)).toThrow('Versão LNX1 não suportada: 2');
  });

  test('rejeita tipo desconhecido', () => {
    const bytes = encodeText(1, 'oi');
    bytes[0] = (1 << 4) | 9;
    expect(() => decodeFrame(bytes)).toThrow('Tipo de frame desconhecido: 9');
  });

  test('rejeita tamanho inconsistente', () => {
    const bytes = encodeText(1, 'oi').slice(0, -1);
    expect(() => decodeFrame(bytes)).toThrow('difere do tamanho recebido');
  });

  test('rejeita payload acima do limite local de 16 KiB', () => {
    expect(() => encodeText(1, 'a'.repeat(16 * 1024 + 1))).toThrow('Payload excede limite');
  });

  test('frame genérico AUDIO preserva flags/ttl/stream', () => {
    const encoded = encodeFrame({
      type: FrameType.Audio, flags: 0b1000, ttl: 3, streamId: 2, sequence: 42,
      payload: new Uint8Array([1, 2, 3]),
    });
    const decoded = decodeFrame(encoded);
    expect(decoded).toMatchObject({ type: FrameType.Audio, flags: 8, ttl: 3, streamId: 2, sequence: 42 });
    expect(Array.from(decoded.payload)).toEqual([1, 2, 3]);
  });
});
