import { describe, expect, test } from 'bun:test';
import { NoiseXXHandshake, type RandomBytes } from './noise';

function seededRandom(seed: number): RandomBytes {
  let state = seed >>> 0;
  return (length) => {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      state = (state * 1664525 + 1013904223) >>> 0;
      out[i] = (state >> 24) & 0xff;
    }
    return out;
  };
}

function handshakePair() {
  const initiator = new NoiseXXHandshake(true, seededRandom(42));
  const responder = new NoiseXXHandshake(false, seededRandom(1337));
  responder.readMessage(initiator.writeMessage());
  initiator.readMessage(responder.writeMessage());
  responder.readMessage(initiator.writeMessage());
  return { initiator: initiator.finish(), responder: responder.finish() };
}

describe('Noise XX', () => {
  test('handshake completo e SAS igual dos dois lados', () => {
    const { initiator, responder } = handshakePair();
    expect(initiator.sasCode).toMatch(/^\d{6}$/);
    expect(initiator.sasCode).toBe(responder.sasCode);
  });

  test('transporte cifra e decifra nos dois sentidos', () => {
    const { initiator, responder } = handshakePair();
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const c1 = initiator.encrypt(enc.encode('olá do iniciador'));
    expect(dec.decode(responder.decrypt(c1))).toBe('olá do iniciador');
    const c2 = responder.encrypt(enc.encode('resposta cifrada'));
    expect(dec.decode(initiator.decrypt(c2))).toBe('resposta cifrada');
    // nonce avança: mesma mensagem gera ciphertext diferente
    const c3 = initiator.encrypt(enc.encode('olá do iniciador'));
    expect(Buffer.from(c3).equals(Buffer.from(c1))).toBe(false);
  });

  test('ciphertext adulterado é rejeitado', () => {
    const { initiator, responder } = handshakePair();
    const ciphertext = initiator.encrypt(new TextEncoder().encode('segredo'));
    ciphertext[0] ^= 0xff;
    expect(() => responder.decrypt(ciphertext)).toThrow();
  });

  test('mensagem fora de ordem é rejeitada', () => {
    const responder = new NoiseXXHandshake(false, seededRandom(7));
    expect(() => responder.writeMessage()).toThrow();
  });
});
