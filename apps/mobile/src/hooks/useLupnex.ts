import { useCallback, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { isNativeAvailable, lupnexNative, type BondedDevice } from '../native/lupnexNative';
import { LupnexSession } from '../session/lupnexSession';
import { FloorArbiter, MAX_PTT_BURST_MS, type ControlMessage } from '../protocol/control';
import { fromBase64, toBase64 } from '../protocol/mesh';
import { encodeFrame } from '../protocol/lnx1';
import type { ChatMessage } from '../types';
import { checkPeerKey, loadOrCreateIdentity, loadState, saveState } from '../storage/persistence';
import { ReconnectPolicy } from '../session/reconnect';

let nextId = 0;
const makeId = () => `${Date.now()}-${nextId++}`;
// Identidade persistente é carregada do SecureStore; até lá, placeholder.
let NODE_ID = 'node-pendente';

export type CallState = 'idle' | 'calling' | 'ringing' | 'in-call';

export function useLupnex() {
  const [status, setStatus] = useState(isNativeAvailable ? 'Desconectado' : 'Módulo nativo indisponível');
  const [connected, setConnected] = useState(false);
  const [peerName, setPeerName] = useState<string | null>(null);
  const [devices, setDevices] = useState<BondedDevice[]>([]);
  const [discovered, setDiscovered] = useState<(BondedDevice & { rssi: number })[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [permissionGranted, setPermissionGranted] = useState(Platform.OS !== 'android');
  const [sasCode, setSasCode] = useState<string | null>(null);
  const [secure, setSecure] = useState(false);
  const [callState, setCallState] = useState<CallState>('idle');
  const [floorHolder, setFloorHolder] = useState<string | null>(null);
  const [sasConfirmed, setSasConfirmed] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const mounted = useRef(true);
  const sessionRef = useRef<LupnexSession | null>(null);
  const floorRef = useRef(new FloorArbiter(NODE_ID));
  const initiatorRef = useRef(false);
  const pttHeldRef = useRef(false);
  const pttTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const identityRef = useRef<{ staticSecret: Uint8Array; nodeId: string } | null>(null);
  const restoredPendingRef = useRef<string[]>([]);
  const messagesRef = useRef<ChatMessage[]>([]);
  const lastConnectRef = useRef<{ kind: 'rfcomm' | 'ble' | 'l2cap'; address: string; psm?: number } | null>(null);
  const manualDisconnectRef = useRef(false);
  const reconnectRef = useRef(new ReconnectPolicy());
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const appendMessage = useCallback((message: ChatMessage) => {
    messagesRef.current = [...messagesRef.current, message].slice(-500);
    setMessages(messagesRef.current);
    saveState({
      messages: messagesRef.current,
      pendingTexts: sessionRef.current ? restoredPendingRef.current : restoredPendingRef.current,
    });
  }, []);

  const pushSystem = useCallback((body: string) => {
    appendMessage({ id: makeId(), author: 'system', body, at: Date.now() });
  }, [appendMessage]);

  /**
   * Permissões por necessidade, não um pacote único:
   * - RFCOMM (pareados) exige só BLUETOOTH_CONNECT no Android 12+; negar
   *   ADVERTISE/SCAN não bloqueia o RFCOMM.
   * - Descoberta BLE exige SCAN (ADVERTISE é opcional: sem ele só não anuncia).
   * - Aguardar BLE exige ADVERTISE (sem anunciar ninguém encontra o aparelho).
   * - Android < 12: BLUETOOTH/ADMIN são de instalação; scan BLE exige
   *   ACCESS_FINE_LOCATION em runtime e áudio exige RECORD_AUDIO em qualquer versão.
   * - POST_NOTIFICATIONS (Android 13+) é pedida em runtime, mas negar não
   *   bloqueia nada — só esconde a notificação do foreground service.
   */
  const requestPermissions = useCallback(
    async (need: { audio?: boolean; ble?: 'scan' | 'advertise' } = {}) => {
      if (Platform.OS !== 'android') {
        setPermissionGranted(true);
        return true;
      }
      const api = typeof Platform.Version === 'number' ? Platform.Version : 0;
      const required: string[] = [];
      const optional: string[] = [];
      if (api >= 31) {
        required.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
        if (need.ble === 'scan') required.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN);
        if (need.ble === 'advertise') {
          required.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE);
        }
        if (need.ble === 'scan') optional.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE);
      } else if (need.ble === 'scan') {
        required.push(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
      }
      if (need.audio) required.push(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      if (api >= 33) optional.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      const wanted = [...new Set([...required, ...optional])];
      if (wanted.length === 0) {
        setPermissionGranted(true);
        return true;
      }
      const result = await PermissionsAndroid.requestMultiple(
        wanted as Parameters<typeof PermissionsAndroid.requestMultiple>[0],
      );
      const granted = required.every(
        (permission) =>
          result[permission as keyof typeof result] === PermissionsAndroid.RESULTS.GRANTED,
      );
      if (need.ble === undefined && !need.audio) setPermissionGranted(granted);
      return granted;
    },
    [],
  );

  /** Controle autenticado; se a sessão não está pronta, ignora sem quebrar. */
  const sendControlSafe = useCallback((message: ControlMessage) => {
    try {
      sessionRef.current?.sendControl(message);
    } catch {
      // Sem sessão segura/SAS: controle não sai (sem downgrade).
    }
  }, []);

  /** Para a captura PTT e cancela o teto de burst (denied, queda, soltar). */
  const stopPttCapture = useCallback(() => {
    if (pttTimerRef.current) {
      clearTimeout(pttTimerRef.current);
      pttTimerRef.current = null;
    }
    lupnexNative.stopPtt();
  }, []);

  /**
   * Abre o microfone do PTT já com o teto de 30 s armado: ao bater, para a
   * captura, libera o floor e avisa — mesmo se o botão continuar segurado.
   * O nativo tem o mesmo teto como backstop (LupnexAudioEngine).
   */
  const startPttCapture = useCallback(() => {
    stopPttCapture();
    lupnexNative.startPtt();
    pttTimerRef.current = setTimeout(() => {
      pttTimerRef.current = null;
      lupnexNative.stopPtt();
      floorRef.current.release(NODE_ID);
      setFloorHolder(floorRef.current.currentHolder);
      sendControlSafe({ kind: 'floor-release', nodeId: NODE_ID });
      pushSystem(`PTT encerrado: limite de ${MAX_PTT_BURST_MS / 1000} s por burst. Solte e segure de novo para falar.`);
    }, MAX_PTT_BURST_MS);
  }, [pushSystem, sendControlSafe, stopPttCapture]);

  const handleControl = useCallback((message: ControlMessage) => {
    const session = sessionRef.current;
    if (!session) return;
    switch (message.kind) {
      case 'floor-request': {
        const reply = floorRef.current.onRemoteRequest(message, Date.now());
        setFloorHolder(floorRef.current.currentHolder);
        // Peer venceu o desempate enquanto eu falava: fecha meu microfone já.
        if (reply.kind === 'floor-grant' && !floorRef.current.localCanSpeak) {
          stopPttCapture();
        }
        sendControlSafe(reply);
        break;
      }
      case 'floor-grant':
        floorRef.current.onRemoteGrant();
        setFloorHolder(floorRef.current.currentHolder);
        if (pttHeldRef.current) {
          startPttCapture();
        } else {
          // Soltou o botão antes do grant chegar: devolve o canal sem abrir o mic.
          floorRef.current.release(NODE_ID);
          setFloorHolder(floorRef.current.currentHolder);
          sendControlSafe({ kind: 'floor-release', nodeId: NODE_ID });
        }
        break;
      case 'floor-denied':
        // Pedido local é otimista e pode já ter aberto o mic: parar na hora.
        floorRef.current.onRemoteDenied(message.holder);
        setFloorHolder(floorRef.current.currentHolder);
        stopPttCapture();
        pushSystem('Canal ocupado: o outro aparelho está falando.');
        break;
      case 'floor-release':
        floorRef.current.release(message.nodeId);
        setFloorHolder(floorRef.current.currentHolder);
        break;
      case 'call-invite':
        setCallState('ringing');
        break;
      case 'call-accept':
        setCallState('in-call');
        lupnexNative.startCallAudio();
        break;
      case 'call-decline':
        setCallState('idle');
        pushSystem('Chamada recusada.');
        break;
      case 'call-end':
        setCallState('idle');
        lupnexNative.stopCallAudio();
        break;
      default:
        break;
    }
  }, [pushSystem, sendControlSafe, startPttCapture, stopPttCapture]);

  const getSession = useCallback(() => {
    if (!sessionRef.current) {
      sessionRef.current = new LupnexSession(
        NODE_ID,
        (frame) => lupnexNative.sendFrame(toBase64(frame)),
        {
          onText: (body) =>
            appendMessage({ id: makeId(), author: 'peer', body, at: Date.now() }),
          onControl: handleControl,
          onSecure: (sas) => {
            setSasCode(sas);
            setSecure(true);
            setSasConfirmed(false);
            pushSystem(`Sessão cifrada (Noise XX). Confira o SAS ${sas} nos dois aparelhos e toque em Confirmar SAS para liberar a conversa.`);
            const remoteKey = sessionRef.current?.remoteStaticKey;
            if (remoteKey) {
              void checkPeerKey(remoteKey).then((changed) => {
                if (changed) {
                  pushSystem('⚠️ A chave do peer MUDOU desde a última conexão. Confira o SAS com atenção redobrada antes de confirmar.');
                }
              }).catch(() => undefined);
            }
          },
          onError: (message) => pushSystem(message),
        },
        (length) => Crypto.getRandomBytes(length),
        {
          staticSecret: identityRef.current?.staticSecret,
          restoredPendingTexts: restoredPendingRef.current,
          onPendingChange: (pending) => {
            restoredPendingRef.current = pending;
            setPendingCount(pending.length);
            saveState({ messages: messagesRef.current, pendingTexts: pending });
          },
        },
      );
    }
    return sessionRef.current;
  }, [appendMessage, handleControl, pushSystem]);

  const refreshDevices = useCallback(() => {
    try {
      setDevices(lupnexNative.getBondedDevices());
    } catch (error) {
      pushSystem(error instanceof Error ? error.message : 'Falha ao listar aparelhos pareados');
    }
  }, [pushSystem]);

  useEffect(() => {
    mounted.current = true;
    const subs = [
      lupnexNative.addListener('onStatus', (event) => {
        if (!mounted.current) return;
        setStatus(event.status);
        setConnected(event.connected);
        setPeerName(event.peerName);
        const session = getSession();
        session.setConnected(event.connected);
        if (event.connected && initiatorRef.current && !session.isSecure) {
          session.startHandshake();
        }
        if (event.connected) {
          reconnectRef.current.reset();
          if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        }
        if (!event.connected) {
          setSecure(false);
          setSasConfirmed(false);
          setSasCode(null);
          lupnexNative.clearAudioKeys();
          // Reconexão automática com backoff (só se não foi manual).
          const last = lastConnectRef.current;
          if (last && !manualDisconnectRef.current) {
            const delay = reconnectRef.current.nextDelayMs();
            if (delay !== null) {
              pushSystem(`Conexão caiu. Tentando reconectar em ${Math.round(delay / 1000)} s…`);
              reconnectTimerRef.current = setTimeout(() => {
                if (!mounted.current || manualDisconnectRef.current) return;
                initiatorRef.current = true;
                if (last.kind === 'rfcomm') lupnexNative.connect(last.address);
                else if (last.kind === 'ble') lupnexNative.connectBle(last.address);
                else lupnexNative.connectL2cap(last.address, last.psm ?? 0);
              }, delay);
            } else {
              pushSystem('Reconexão automática esgotou as tentativas. Conecte manualmente.');
            }
          }
          setCallState('idle');
          pttHeldRef.current = false;
          stopPttCapture();
          lupnexNative.stopCallAudio();
          floorRef.current.release(NODE_ID);
          setFloorHolder(null);
        }
      }),
      lupnexNative.addListener('onMessage', () => {
        // Texto puro do transporte é recusado: só sessão Noise entrega texto.
        if (mounted.current) pushSystem('Mensagem em texto puro recusada (downgrade bloqueado).');
      }),
      lupnexNative.addListener('onAudioLevel', (event) => {
        if (mounted.current) setAudioLevel(event.level);
      }),
      lupnexNative.addListener('onFrame', (event) => {
        if (!mounted.current) return;
        const frame = encodeFrame({
          type: event.type as never,
          flags: event.flags,
          ttl: event.ttl,
          streamId: event.streamId,
          sequence: event.sequence,
          payload: fromBase64(event.payloadBase64),
        });
        getSession().handleFrameBytes(frame);
      }),
      lupnexNative.addListener('onDiscovered', (event) => {
        if (!mounted.current) return;
        setDiscovered((prev) => {
          const rest = prev.filter((device) => device.address !== event.address);
          return [...rest, event].sort((a, b) => b.rssi - a.rssi);
        });
      }),
      lupnexNative.addListener('onError', (event) => {
        if (mounted.current) pushSystem(event.message);
      }),
    ];
    void (async () => {
      try {
        const [identity, state] = await Promise.all([
          loadOrCreateIdentity((length) => Crypto.getRandomBytes(length)),
          loadState(),
        ]);
        identityRef.current = identity;
        NODE_ID = identity.nodeId;
        floorRef.current = new FloorArbiter(NODE_ID);
        restoredPendingRef.current = state.pendingTexts;
        setPendingCount(state.pendingTexts.length);
        messagesRef.current = state.messages;
        if (mounted.current) setMessages(state.messages);
        // Sessão criada antes da identidade é descartada para usar a chave certa.
        sessionRef.current = null;
      } catch {
        pushSystem('Não foi possível carregar identidade/histórico locais.');
      }
      const granted = await requestPermissions();
      if (granted && mounted.current) refreshDevices();
    })();
    return () => {
      mounted.current = false;
      subs.forEach((sub) => { sub.remove(); });
    };
  }, [getSession, pushSystem, refreshDevices, requestPermissions, stopPttCapture]);

  const startServer = useCallback(async () => {
    initiatorRef.current = false;
    manualDisconnectRef.current = false;
    lastConnectRef.current = null;
    if (await requestPermissions()) lupnexNative.startServer();
  }, [requestPermissions]);

  const connect = useCallback(
    async (device: BondedDevice) => {
      initiatorRef.current = true;
      manualDisconnectRef.current = false;
      lastConnectRef.current = { kind: 'rfcomm', address: device.address };
      reconnectRef.current.reset();
      if (await requestPermissions()) lupnexNative.connect(device.address);
    },
    [requestPermissions],
  );

  const startBleDiscovery = useCallback(async () => {
    if (await requestPermissions({ ble: 'scan' })) lupnexNative.startBleDiscovery();
  }, [requestPermissions]);

  const startBleServer = useCallback(async () => {
    initiatorRef.current = false;
    manualDisconnectRef.current = false;
    lastConnectRef.current = null;
    if (await requestPermissions({ ble: 'advertise' })) lupnexNative.startBleServer();
  }, [requestPermissions]);

  const connectL2cap = useCallback(
    async (device: BondedDevice, psm: number) => {
      initiatorRef.current = true;
      manualDisconnectRef.current = false;
      lastConnectRef.current = { kind: 'l2cap', address: device.address, psm };
      reconnectRef.current.reset();
      if (await requestPermissions()) lupnexNative.connectL2cap(device.address, psm);
    },
    [requestPermissions],
  );

  const connectBle = useCallback(
    async (device: BondedDevice) => {
      initiatorRef.current = true;
      manualDisconnectRef.current = false;
      lastConnectRef.current = { kind: 'ble', address: device.address };
      reconnectRef.current.reset();
      if (await requestPermissions()) lupnexNative.connectBle(device.address);
    },
    [requestPermissions],
  );

  const disconnect = useCallback(() => {
    manualDisconnectRef.current = true;
    lastConnectRef.current = null;
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    lupnexNative.clearAudioKeys();
    setSasConfirmed(false);
    pttHeldRef.current = false;
    stopPttCapture();
    getSession().setConnected(false);
    lupnexNative.disconnect();
  }, [getSession, stopPttCapture]);

  const sendText = useCallback(
    (text: string) => {
      const normalized = text.trim();
      if (!normalized) return;
      try {
        const session = getSession();
        session.sendText(normalized);
        appendMessage({ id: makeId(), author: 'me', body: normalized, at: Date.now() });
        if (!session.isReady) {
          pushSystem('Mensagem na fila: sai cifrada quando a sessão estiver segura e o SAS confirmado.');
        }
      } catch (error) {
        pushSystem(error instanceof Error ? error.message : 'Falha ao enviar');
      }
    },
    [appendMessage, getSession, pushSystem],
  );

  const confirmSas = useCallback(() => {
    const session = getSession();
    session.confirmSas();
    setSasConfirmed(true);
    const keys = session.audioKeys;
    if (keys) lupnexNative.setAudioKeys(toBase64(keys.sendKey), toBase64(keys.receiveKey));
    pushSystem('SAS confirmado. Conversa liberada (texto, PTT e chamada cifrados).');
  }, [getSession, pushSystem]);

  const sendMeshText = useCallback((text: string) => {
    const normalized = text.trim();
    if (!normalized) return;
    try {
      getSession().sendMeshText(normalized);
      appendMessage({ id: makeId(), author: 'me', body: `🕸️ ${normalized}`, at: Date.now() });
    } catch (error) {
      pushSystem(error instanceof Error ? error.message : 'Falha no mesh');
    }
  }, [appendMessage, getSession, pushSystem]);

  const pttPress = useCallback(async () => {
    if (!getSession().isReady) {
      pushSystem('PTT bloqueado: confirme o SAS antes de falar.');
      return;
    }
    pttHeldRef.current = true;
    if (!(await requestPermissions({ audio: true }))) {
      pttHeldRef.current = false;
      return;
    }
    if (!pttHeldRef.current) return; // soltou enquanto a permissão era pedida
    const request = floorRef.current.requestLocal(Date.now());
    setFloorHolder(floorRef.current.currentHolder);
    sendControlSafe(request);
    if (floorRef.current.localCanSpeak) {
      // Otimista: abre já; se vier floor-denied, handleControl para na hora.
      startPttCapture();
    } else {
      pushSystem('Canal ocupado: aguardando o outro aparelho liberar.');
    }
  }, [getSession, pushSystem, requestPermissions, sendControlSafe, startPttCapture]);

  const pttRelease = useCallback(() => {
    pttHeldRef.current = false;
    stopPttCapture();
    floorRef.current.release(NODE_ID);
    setFloorHolder(floorRef.current.currentHolder);
    sendControlSafe({ kind: 'floor-release', nodeId: NODE_ID });
  }, [sendControlSafe, stopPttCapture]);

  const callInvite = useCallback(async () => {
    if (!getSession().isReady) {
      pushSystem('Chamada bloqueada: confirme o SAS antes de ligar.');
      return;
    }
    if (!(await requestPermissions({ audio: true }))) return;
    setCallState('calling');
    sendControlSafe({ kind: 'call-invite', nodeId: NODE_ID });
  }, [getSession, pushSystem, requestPermissions, sendControlSafe]);

  const callAccept = useCallback(async () => {
    if (!(await requestPermissions({ audio: true }))) return;
    setCallState('in-call');
    sendControlSafe({ kind: 'call-accept', nodeId: NODE_ID });
    lupnexNative.startCallAudio();
  }, [requestPermissions, sendControlSafe]);

  const callDecline = useCallback(() => {
    setCallState('idle');
    sendControlSafe({ kind: 'call-decline', nodeId: NODE_ID });
  }, [sendControlSafe]);

  const callEnd = useCallback(() => {
    setCallState('idle');
    lupnexNative.stopCallAudio();
    sendControlSafe({ kind: 'call-end', nodeId: NODE_ID });
  }, [sendControlSafe]);

  return {
    isNativeAvailable,
    status,
    connected,
    peerName,
    devices,
    discovered,
    messages,
    permissionGranted,
    secure,
    sasCode,
    sasConfirmed,
    ready: connected && secure && sasConfirmed,
    audioLevel,
    pendingCount,
    callState,
    floorHolder,
    nodeId: NODE_ID,
    refreshDevices,
    startServer,
    connect,
    startBleDiscovery,
    startBleServer,
    connectBle,
    connectL2cap,
    disconnect,
    sendText,
    sendMeshText,
    confirmSas,
    pttPress,
    pttRelease,
    callInvite,
    callAccept,
    callDecline,
    callEnd,
  };
}
