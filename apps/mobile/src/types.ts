export interface BondedDevice {
  name: string;
  address: string;
}

export interface ChatMessage {
  id: string;
  author: 'me' | 'peer' | 'system';
  body: string;
  at: number;
}
