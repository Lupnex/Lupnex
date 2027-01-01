export interface BondedDevice {
  name: string;
  address: string;
}

export interface StatusEvent {
  status: string;
  connected: boolean;
  peerName: string | null;
}

export interface MessageEvent {
  body: string;
  sequence: number;
}

export interface ErrorEvent {
  message: string;
}

export interface FrameEvent {
  type: number;
  flags: number;
  ttl: number;
  streamId: number;
  sequence: number;
  payloadBase64: string;
}

export interface DiscoveredEvent {
  name: string;
  address: string;
  rssi: number;
}

export interface AudioLevelEvent {
  /** Nível RMS normalizado 0..1 da captura/reprodução. */
  level: number;
}

export type LupnexNativeEvents = {
  onAudioLevel: (event: AudioLevelEvent) => void;
  onStatus: (event: StatusEvent) => void;
  onMessage: (event: MessageEvent) => void;
  onError: (event: ErrorEvent) => void;
  onFrame: (event: FrameEvent) => void;
  onDiscovered: (event: DiscoveredEvent) => void;
};
