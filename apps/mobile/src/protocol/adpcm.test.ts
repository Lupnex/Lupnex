import { describe, expect, test } from 'bun:test';
import { adpcmDecode, adpcmEncode, newAdpcmState } from './adpcm';

describe('IMA ADPCM', () => {
  test('senoide 440 Hz reconstrói com erro pequeno', () => {
    const sampleRate = 16000;
    const pcm = new Int16Array(sampleRate / 2);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000);
    }
    const encoded = adpcmEncode(newAdpcmState(), pcm);
    expect(encoded.length).toBe(pcm.length / 2);
    const decoded = adpcmDecode(newAdpcmState(), encoded);
    let errorSum = 0;
    for (let i = 200; i < pcm.length; i++) errorSum += Math.abs(decoded[i] - pcm[i]);
    const meanError = errorSum / (pcm.length - 200);
    expect(meanError).toBeLessThan(600);
  });

  test('silêncio permanece silêncio', () => {
    const encoded = adpcmEncode(newAdpcmState(), new Int16Array(320));
    const decoded = adpcmDecode(newAdpcmState(), encoded);
    expect(Math.max(...Array.from(decoded).map(Math.abs))).toBeLessThan(50);
  });
});
