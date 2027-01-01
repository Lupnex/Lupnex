// Persistência local: identidade Noise no SecureStore (Keystore/Keychain),
// histórico de mensagens e fila offline em arquivo no diretório de documentos.
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import { fromBase64, toBase64 } from '../protocol/mesh';
import type { ChatMessage } from '../types';

const IDENTITY_KEY = 'lupnex.noise.staticSecret.v1';
const NODE_ID_KEY = 'lupnex.nodeId.v1';
const PEER_KEY_KEY = 'lupnex.peerStaticKey.v1';
const STATE_FILE = 'lupnex-state-v1.json';
const MAX_HISTORY = 500;

export interface PersistedState {
  messages: ChatMessage[];
  pendingTexts: string[];
}

export function sanitizeState(raw: unknown): PersistedState {
  if (typeof raw !== 'object' || raw === null) return { messages: [], pendingTexts: [] };
  const obj = raw as { messages?: unknown; pendingTexts?: unknown };
  const messages = Array.isArray(obj.messages)
    ? obj.messages.filter((m): m is ChatMessage =>
        typeof m === 'object' && m !== null &&
        typeof (m as ChatMessage).id === 'string' &&
        typeof (m as ChatMessage).body === 'string' &&
        ['me', 'peer', 'system'].includes((m as ChatMessage).author),
      ).slice(-MAX_HISTORY)
    : [];
  const pendingTexts = Array.isArray(obj.pendingTexts)
    ? obj.pendingTexts.filter((t): t is string => typeof t === 'string').slice(0, 100)
    : [];
  return { messages, pendingTexts };
}

/** Identidade Noise persistente: gera uma vez, guarda no cofre da plataforma. */
export async function loadOrCreateIdentity(
  randomBytes: (length: number) => Uint8Array,
): Promise<{ staticSecret: Uint8Array; nodeId: string }> {
  const [savedSecret, savedNodeId] = await Promise.all([
    SecureStore.getItemAsync(IDENTITY_KEY),
    SecureStore.getItemAsync(NODE_ID_KEY),
  ]);
  let staticSecret: Uint8Array;
  if (savedSecret) {
    staticSecret = fromBase64(savedSecret);
    if (staticSecret.length !== 32) staticSecret = randomBytes(32);
  } else {
    staticSecret = randomBytes(32);
  }
  if (!savedSecret || fromBase64(savedSecret).length !== 32) {
    await SecureStore.setItemAsync(IDENTITY_KEY, toBase64(staticSecret));
  }
  let nodeId = savedNodeId;
  if (!nodeId) {
    nodeId = `node-${toBase64(randomBytes(6)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase()}`;
    await SecureStore.setItemAsync(NODE_ID_KEY, nodeId);
  }
  return { staticSecret, nodeId };
}

/** TOFU: lembra a chave estática do peer; retorna true se mudou (alerta MITM). */
export async function checkPeerKey(remoteStaticKey: Uint8Array): Promise<boolean> {
  const encoded = toBase64(remoteStaticKey);
  const saved = await SecureStore.getItemAsync(PEER_KEY_KEY);
  if (!saved) {
    await SecureStore.setItemAsync(PEER_KEY_KEY, encoded);
    return false;
  }
  return saved !== encoded;
}

function stateUri(): string | null {
  return FileSystem.documentDirectory ? `${FileSystem.documentDirectory}${STATE_FILE}` : null;
}

export async function loadState(): Promise<PersistedState> {
  const uri = stateUri();
  if (!uri) return { messages: [], pendingTexts: [] };
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) return { messages: [], pendingTexts: [] };
    return sanitizeState(JSON.parse(await FileSystem.readAsStringAsync(uri)));
  } catch {
    return { messages: [], pendingTexts: [] };
  }
}

let saveChain: Promise<void> = Promise.resolve();
export function saveState(state: PersistedState): void {
  const uri = stateUri();
  if (!uri) return;
  const payload = JSON.stringify({
    messages: state.messages.slice(-MAX_HISTORY),
    pendingTexts: state.pendingTexts.slice(0, 100),
  });
  saveChain = saveChain.then(() => FileSystem.writeAsStringAsync(uri, payload)).catch(() => undefined);
}
