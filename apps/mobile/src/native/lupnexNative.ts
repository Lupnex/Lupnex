import { Platform } from 'react-native';
import type { BondedDevice, LupnexNativeEvents } from '../../modules/lupnex-native/src/LupnexNative.types';

export type { BondedDevice, LupnexNativeEvents };

type NativeModuleShape = {
  getBondedDevices(): BondedDevice[];
  startServer(): void;
  connect(address: string): void;
  startBleDiscovery(): void;
  stopBleDiscovery(): void;
  startBleServer(): void;
  connectBle(address: string): void;
  connectL2cap(address: string, psm: number): void;
  sendText(text: string): void;
  sendFrame(frameBase64: string): void;
  startPtt(): void;
  stopPtt(): void;
  startCallAudio(): void;
  stopCallAudio(): void;
  setAudioKeys(sendKeyBase64: string, receiveKeyBase64: string): void;
  clearAudioKeys(): void;
  disconnect(): void;
  getStatus(): string;
  addListener<EventName extends keyof LupnexNativeEvents>(
    eventName: EventName,
    listener: LupnexNativeEvents[EventName],
  ): { remove(): void };
};

let nativeModule: NativeModuleShape | null = null;
try {
  if (Platform.OS === 'android' || Platform.OS === 'ios') {
    // Development build: módulo local autolinkado. Em Expo Go/web isto falha
    // e a UI mostra o estado "módulo nativo indisponível" sem quebrar.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    nativeModule = require('../../modules/lupnex-native/src/LupnexNativeModule').default;
  }
} catch {
  nativeModule = null;
}

export const isNativeAvailable = nativeModule !== null;

const unavailable = (): never => {
  throw new Error('Módulo nativo Lupnex indisponível (use development build)');
};

export const lupnexNative: NativeModuleShape = nativeModule ?? {
  getBondedDevices: () => [],
  startServer: unavailable,
  connect: unavailable,
  startBleDiscovery: unavailable,
  stopBleDiscovery: () => undefined,
  startBleServer: unavailable,
  connectBle: unavailable,
  connectL2cap: unavailable,
  sendText: unavailable,
  sendFrame: unavailable,
  startPtt: unavailable,
  stopPtt: () => undefined,
  startCallAudio: unavailable,
  stopCallAudio: () => undefined,
  setAudioKeys: () => undefined,
  clearAudioKeys: () => undefined,
  disconnect: () => undefined,
  getStatus: () => 'Módulo nativo indisponível',
  addListener: () => ({ remove: () => undefined }),
};
