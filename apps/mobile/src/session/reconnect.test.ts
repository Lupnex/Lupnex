import { describe, expect, test } from 'bun:test';
import { ReconnectPolicy } from './reconnect';

describe('reconexão com backoff', () => {
  test('cresce exponencial com teto e desiste no limite', () => {
    const policy = new ReconnectPolicy(1000, 30_000, 8);
    const noJitter = () => 0.5; // fator 1.0
    expect(policy.nextDelayMs(noJitter)).toBe(1000);
    expect(policy.nextDelayMs(noJitter)).toBe(2000);
    expect(policy.nextDelayMs(noJitter)).toBe(4000);
    expect(policy.nextDelayMs(noJitter)).toBe(8000);
    expect(policy.nextDelayMs(noJitter)).toBe(16000);
    expect(policy.nextDelayMs(noJitter)).toBe(30000);
    expect(policy.nextDelayMs(noJitter)).toBe(30000);
    expect(policy.nextDelayMs(noJitter)).toBe(30000);
    expect(policy.nextDelayMs(noJitter)).toBeNull();
    policy.reset();
    expect(policy.nextDelayMs(noJitter)).toBe(1000);
  });
});
