import { describe, expect, test } from 'bun:test';
import { decodeFrame, encodeText } from './lnx1';
import { FloorArbiter, decodeControl, encodeControl } from './control';
import { MeshRouter, StoreForwardQueue, decodeRelay, encodeRelay, isSequenceNewer } from './mesh';

describe('controle', () => {
  test('round-trip de mensagens de controle', () => {
    const frame = decodeFrame(encodeControl(7, { kind: 'call-invite', nodeId: 'node-a' }));
    expect(decodeControl(frame)).toEqual({ kind: 'call-invite', nodeId: 'node-a' });
  });

  test('floor: um falante por vez e liberação', () => {
    const arbiter = new FloorArbiter('node-a');
    arbiter.requestLocal(1000);
    expect(arbiter.localCanSpeak).toBe(true);
    const denied = arbiter.onRemoteRequest({ kind: 'floor-request', nodeId: 'node-b', at: 2000 }, 2000);
    expect(denied.kind).toBe('floor-denied');
    arbiter.release('node-a');
    const granted = arbiter.onRemoteRequest({ kind: 'floor-request', nodeId: 'node-b', at: 3000 }, 3000);
    expect(granted.kind).toBe('floor-grant');
    expect(arbiter.currentHolder).toBe('node-b');
  });

  test('floor: denied derruba o holder local otimista', () => {
    const arbiter = new FloorArbiter('node-a');
    arbiter.requestLocal(1000);
    expect(arbiter.localCanSpeak).toBe(true);
    arbiter.onRemoteDenied('node-b', 1100);
    expect(arbiter.localCanSpeak).toBe(false);
    expect(arbiter.currentHolder).toBe('node-b');
  });

  test('floor: pedido local não rouba canal do peer dentro do burst', () => {
    const arbiter = new FloorArbiter('node-a', 30_000);
    arbiter.onRemoteDenied('node-b', 1000);
    arbiter.requestLocal(2000);
    expect(arbiter.localCanSpeak).toBe(false);
    expect(arbiter.currentHolder).toBe('node-b');
    // Depois do teto de 30 s o canal volta a ser pedível.
    expect(arbiter.isExpired(31_001)).toBe(true);
    arbiter.requestLocal(31_001);
    expect(arbiter.localCanSpeak).toBe(true);
    expect(arbiter.localBurstRemainingMs(31_001)).toBe(30_000);
  });

  test('floor: burst expirado libera para o peer', () => {
    const arbiter = new FloorArbiter('node-a', 30_000);
    arbiter.requestLocal(0);
    const granted = arbiter.onRemoteRequest({ kind: 'floor-request', nodeId: 'node-b', at: 31_000 }, 31_000);
    expect(granted.kind).toBe('floor-grant');
  });
});

describe('mesh', () => {
  test('relay entrega, encaminha com TTL-1 e descarta duplicata', () => {
    const origin = new MeshRouter('node-a');
    const middle = new MeshRouter('node-b');
    const envelope = origin.originate(encodeText(5, 'oi mesh'), 5, 3);

    const first = middle.route(envelope);
    expect(first.action).toBe('forward');
    if (first.action === 'forward') expect(first.envelope.ttl).toBe(2);

    const duplicate = middle.route(envelope);
    expect(duplicate).toEqual({ action: 'drop', reason: 'duplicate' });
  });

  test('TTL 1 entrega o frame interno', () => {
    const origin = new MeshRouter('node-a');
    const edge = new MeshRouter('node-c');
    const envelope = origin.originate(encodeText(9, 'fim da linha'), 9, 1);
    const decision = edge.route(envelope);
    expect(decision.action).toBe('deliver');
    if (decision.action === 'deliver') {
      expect(new TextDecoder().decode(decision.inner.payload)).toBe('fim da linha');
    }
  });

  test('envelope sobrevive ao frame RELAY', () => {
    const origin = new MeshRouter('node-a');
    const envelope = origin.originate(encodeText(1, 'x'), 1, 4);
    const decoded = decodeRelay(decodeFrame(encodeRelay(1, envelope)));
    expect(decoded).toEqual(envelope);
  });

  test('store-and-forward respeita teto e expiração', () => {
    const queue = new StoreForwardQueue(2, 1000);
    expect(queue.enqueue(new Uint8Array([1]), 0)).toBe(true);
    expect(queue.enqueue(new Uint8Array([2]), 0)).toBe(true);
    expect(queue.enqueue(new Uint8Array([3]), 0)).toBe(false);
    expect(queue.drain(500)).toHaveLength(2);
    queue.enqueue(new Uint8Array([4]), 0);
    expect(queue.drain(2000)).toHaveLength(0);
  });

  test('seq wrap-aware', () => {
    expect(isSequenceNewer(1, 65535)).toBe(true);
    expect(isSequenceNewer(65535, 1)).toBe(false);
    expect(isSequenceNewer(5, 5)).toBe(false);
  });
});
