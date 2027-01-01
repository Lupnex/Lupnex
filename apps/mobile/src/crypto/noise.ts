// Noise XX (Noise_XX_25519_ChaChaPoly_SHA256) em TypeScript.
// Primitivas auditadas @noble/*; a máquina de estados segue a spec do Noise:
//   -> e
//   <- e, ee, s, es
//   -> s, se
// Identidade estática pode ser persistente (staticSecret injetado pelo app,
// guardado no SecureStore/Keychain) ou efêmera por sessão.
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

const PROTOCOL_NAME = 'Noise_XX_25519_ChaChaPoly_SHA256';
const HASH_LEN = 32;

export type RandomBytes = (length: number) => Uint8Array;

const defaultRandom: RandomBytes = (length) => {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
};

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function hkdf2(salt: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const temp = hmac(sha256, salt, ikm);
  const out1 = hmac(sha256, temp, new Uint8Array([0x01]));
  const out2 = hmac(sha256, temp, concat(out1, new Uint8Array([0x02])));
  return [out1, out2];
}

function nonceBytes(counter: number): Uint8Array {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setUint32(4, counter >>> 0, true);
  view.setUint32(8, Math.floor(counter / 0x100000000), true);
  return nonce;
}

class CipherState {
  private key: Uint8Array | null = null;
  private counter = 0;

  setKey(key: Uint8Array) {
    this.key = key;
    this.counter = 0;
  }

  hasKey(): boolean {
    return this.key !== null;
  }

  encrypt(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (!this.key) return plaintext;
    const cipher = chacha20poly1305(this.key, nonceBytes(this.counter++), ad);
    return cipher.encrypt(plaintext);
  }

  decrypt(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (!this.key) return ciphertext;
    const cipher = chacha20poly1305(this.key, nonceBytes(this.counter++), ad);
    return cipher.decrypt(ciphertext);
  }
}

export interface NoiseTransport {
  encrypt(plaintext: Uint8Array): Uint8Array;
  decrypt(ciphertext: Uint8Array): Uint8Array;
  sasCode: string;
  remoteStaticKey: Uint8Array;
  /** Chaves ChaCha20-Poly1305 do áudio nativo, derivadas do handshake. */
  audioSendKey: Uint8Array;
  audioReceiveKey: Uint8Array;
}

export class NoiseXXHandshake {
  private readonly initiator: boolean;
  private readonly random: RandomBytes;
  private readonly staticSecret: Uint8Array;
  private readonly staticPublic: Uint8Array;
  private ephemeralSecret: Uint8Array | null = null;
  private ephemeralPublic: Uint8Array | null = null;
  private remoteEphemeral: Uint8Array | null = null;
  private remoteStatic: Uint8Array | null = null;
  private chainingKey: Uint8Array;
  private handshakeHash: Uint8Array;
  private readonly cipher = new CipherState();
  private step = 0;

  constructor(initiator: boolean, random: RandomBytes = defaultRandom, staticSecret?: Uint8Array) {
    this.initiator = initiator;
    this.random = random;
    this.staticSecret = staticSecret ?? random(32);
    this.staticPublic = x25519.getPublicKey(this.staticSecret);
    const name = new TextEncoder().encode(PROTOCOL_NAME);
    this.handshakeHash = name.length <= HASH_LEN
      ? concat(name, new Uint8Array(HASH_LEN - name.length))
      : sha256(name);
    this.chainingKey = this.handshakeHash.slice();
    this.mixHash(new Uint8Array(0)); // prologue vazio
  }

  private mixHash(data: Uint8Array) {
    this.handshakeHash = sha256(concat(this.handshakeHash, data));
  }

  private mixKey(ikm: Uint8Array) {
    const [ck, tempKey] = hkdf2(this.chainingKey, ikm);
    this.chainingKey = ck;
    this.cipher.setKey(tempKey);
  }

  private encryptAndHash(plaintext: Uint8Array): Uint8Array {
    const ciphertext = this.cipher.encrypt(this.handshakeHash, plaintext);
    this.mixHash(ciphertext);
    return ciphertext;
  }

  private decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    const plaintext = this.cipher.decrypt(this.handshakeHash, ciphertext);
    this.mixHash(ciphertext);
    return plaintext;
  }

  private dh(secret: Uint8Array, publicKey: Uint8Array): Uint8Array {
    return x25519.getSharedSecret(secret, publicKey);
  }

  /** Produz a próxima mensagem do handshake. Chamadas: iniciador 2x, respondente 1x. */
  writeMessage(payload: Uint8Array = new Uint8Array(0)): Uint8Array {
    if (this.initiator && this.step === 0) {
      this.ephemeralSecret = this.random(32);
      this.ephemeralPublic = x25519.getPublicKey(this.ephemeralSecret);
      this.mixHash(this.ephemeralPublic);
      this.step = 1;
      return concat(this.ephemeralPublic, this.encryptAndHash(payload));
    }
    if (!this.initiator && this.step === 1) {
      this.ephemeralSecret = this.random(32);
      this.ephemeralPublic = x25519.getPublicKey(this.ephemeralSecret);
      this.mixHash(this.ephemeralPublic);
      this.mixKey(this.dh(this.ephemeralSecret, this.remoteEphemeral!));
      const encryptedStatic = this.encryptAndHash(this.staticPublic);
      this.mixKey(this.dh(this.staticSecret, this.remoteEphemeral!));
      this.step = 2;
      return concat(this.ephemeralPublic, encryptedStatic, this.encryptAndHash(payload));
    }
    if (this.initiator && this.step === 2) {
      const encryptedStatic = this.encryptAndHash(this.staticPublic);
      this.mixKey(this.dh(this.staticSecret, this.remoteEphemeral!));
      this.step = 3;
      return concat(encryptedStatic, this.encryptAndHash(payload));
    }
    throw new Error(`writeMessage fora de ordem (step=${this.step}, initiator=${this.initiator})`);
  }

  /** Consome a mensagem do peer. */
  readMessage(message: Uint8Array): Uint8Array {
    if (!this.initiator && this.step === 0) {
      this.remoteEphemeral = message.slice(0, 32);
      this.mixHash(this.remoteEphemeral);
      this.step = 1;
      return this.decryptAndHash(message.slice(32));
    }
    if (this.initiator && this.step === 1) {
      this.remoteEphemeral = message.slice(0, 32);
      this.mixHash(this.remoteEphemeral);
      this.mixKey(this.dh(this.ephemeralSecret!, this.remoteEphemeral));
      this.remoteStatic = this.decryptAndHash(message.slice(32, 32 + 48));
      this.mixKey(this.dh(this.ephemeralSecret!, this.remoteStatic));
      this.step = 2;
      return this.decryptAndHash(message.slice(80));
    }
    if (!this.initiator && this.step === 2) {
      this.remoteStatic = this.decryptAndHash(message.slice(0, 48));
      this.mixKey(this.dh(this.ephemeralSecret!, this.remoteStatic));
      this.step = 3;
      return this.decryptAndHash(message.slice(48));
    }
    throw new Error(`readMessage fora de ordem (step=${this.step}, initiator=${this.initiator})`);
  }

  get done(): boolean {
    return this.step === 3;
  }

  /** Split final: duas CipherStates de transporte (envio/recepção conforme o papel). */
  finish(): NoiseTransport {
    if (!this.done || !this.remoteStatic) throw new Error('Handshake Noise incompleto');
    const [k1, k2] = hkdf2(this.chainingKey, new Uint8Array(0));
    const send = new CipherState();
    const receive = new CipherState();
    send.setKey(this.initiator ? k1 : k2);
    receive.setKey(this.initiator ? k2 : k1);
    const [a1, a2] = hkdf2(this.chainingKey, new TextEncoder().encode('lupnex-audio-v1'));
    const hash = this.handshakeHash;
    const sasValue = new DataView(hash.buffer, hash.byteOffset, 4).getUint32(0, false) % 1_000_000;
    return {
      encrypt: (plaintext) => send.encrypt(new Uint8Array(0), plaintext),
      decrypt: (ciphertext) => receive.decrypt(new Uint8Array(0), ciphertext),
      sasCode: String(sasValue).padStart(6, '0'),
      remoteStaticKey: this.remoteStatic,
      audioSendKey: this.initiator ? a1 : a2,
      audioReceiveKey: this.initiator ? a2 : a1,
    };
  }
}
