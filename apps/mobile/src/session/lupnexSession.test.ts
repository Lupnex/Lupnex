import { describe, expect, test } from 'bun:test';
import { LupnexSession } from './lupnexSession';
import type { ControlMessage } from '../protocol/control';

function seeded(seed: number) {
  let state = seed >>> 0;
  return (length: number) => {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      state = (state * 1664525 + 1013904223) >>> 0;
      out[i] = (state >> 24) & 0xff;
    }
    return out;
  };
}

function pair() {
  const aTexts: string[] = [];
  const bTexts: string[] = [];
  const aControls: ControlMessage[] = [];
  const bControls: ControlMessage[] = [];
  let a!: LupnexSession;
  let b!: LupnexSession;
  a = new LupnexSession('node-a', (frame) => b.handleFrameBytes(frame), {
    onText: (t) => aTexts.push(t),
    onControl: (m) => aControls.push(m),
    onSecure: () => undefined,
    onError: (m) => { throw new Error(m); },
  }, seeded(11));
  b = new LupnexSession('node-b', (frame) => a.handleFrameBytes(frame), {
    onText: (t) => bTexts.push(t),
    onControl: (m) => bControls.push(m),
    onSecure: () => undefined,
    onError: (m) => { throw new Error(m); },
  }, seeded(22));
  a.setConnected(true);
  b.setConnected(true);
  return { a, b, aTexts, bTexts, aControls, bControls };
}

describe('sessão Lupnex', () => {
  test('handshake Noise via CTRL e texto cifrado ponta a ponta', () => {
    const { a, b, aTexts, bTexts } = pair();
    a.startHandshake();
    expect(a.isSecure).toBe(true);
    expect(b.isSecure).toBe(true);
    expect(a.sasCode).toBe(b.sasCode);
    expect(a.isReady).toBe(false); // SAS ainda não confirmado: trava fechada
    a.confirmSas();
    b.confirmSas();
    expect(a.isReady).toBe(true);
    a.sendText('segredo de proximidade');
    b.sendText('resposta cifrada');
    expect(bTexts).toEqual(['segredo de proximidade']);
    expect(aTexts).toEqual(['resposta cifrada']);
  });

  test('controle de chamada atravessa a sessão (autenticado, após SAS)', () => {
    const { a, b, bControls } = pair();
    a.startHandshake();
    a.confirmSas();
    b.confirmSas();
    a.sendControl({ kind: 'call-invite', nodeId: 'node-a' });
    expect(bControls).toEqual([{ kind: 'call-invite', nodeId: 'node-a' }]);
  });

  test('sem downgrade: texto/controle em claro são recusados', () => {
    const { a, b, bTexts, bControls } = pair();
    // Controle em claro antes do handshake: recusado, não entregue.
    expect(() => a.sendControl({ kind: 'call-end', nodeId: 'node-a' })).toThrow();
    // Texto antes da sessão segura vai para a fila, não sai em claro.
    a.sendText('não pode vazar');
    expect(bTexts).toEqual([]);
    expect(a.pendingCount).toBe(1);
    a.startHandshake();
    // Handshake feito mas SAS não confirmado: fila continua retida.
    expect(bTexts).toEqual([]);
    a.confirmSas();
    b.confirmSas();
    expect(bTexts).toEqual(['não pode vazar']);
    expect(a.pendingCount).toBe(0);
    expect(bControls).toEqual([]);
  });

  test('chaves de áudio derivadas casam entre os peers', () => {
    const { a, b } = pair();
    a.startHandshake();
    expect(a.audioKeys).toBeNull(); // antes do SAS, sem chave de áudio
    a.confirmSas();
    b.confirmSas();
    expect(a.audioKeys?.sendKey).toEqual(b.audioKeys?.receiveKey);
    expect(a.audioKeys?.receiveKey).toEqual(b.audioKeys?.sendKey);
  });

  test('mesh entrega texto e store-and-forward guarda offline', () => {
    const { a, b, bTexts } = pair();
    a.startHandshake();
    a.confirmSas();
    b.confirmSas();
    a.sendMeshText('oi via mesh', 3);
    expect(bTexts).toEqual(['oi via mesh']);

    b.setConnected(false);
    const queued: Uint8Array[] = [];
    const offline = new LupnexSession('node-c', (frame) => queued.push(frame), {
      onText: () => undefined,
      onControl: () => undefined,
      onSecure: () => undefined,
      onError: () => undefined,
    }, seeded(33));
    offline.sendText('guardado');
    expect(queued).toHaveLength(0);
    expect(offline.pendingCount).toBe(1); // fila offline, nunca texto puro
    offline.setConnected(true);
    expect(queued).toHaveLength(0); // sem sessão segura+SAS, continua na fila
  });
});
