import { NativeModule, requireNativeModule } from 'expo';
import type { BondedDevice, LupnexNativeEvents } from './LupnexNative.types';

declare class LupnexNativeModule extends NativeModule<LupnexNativeEvents> {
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
}

export default requireNativeModule<LupnexNativeModule>('LupnexNative');
