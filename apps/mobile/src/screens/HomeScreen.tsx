import { useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLupnex } from '../hooks/useLupnex';
import type { ChatMessage } from '../types';

function MessageBubble({ message }: { message: ChatMessage }) {
  if (message.author === 'system') {
    return <Text style={styles.systemMessage}>{message.body}</Text>;
  }
  const mine = message.author === 'me';
  return (
    <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubblePeer]}>
      <Text style={mine ? styles.bubbleTextMine : styles.bubbleText}>{message.body}</Text>
    </View>
  );
}

export default function HomeScreen() {
  const lupnex = useLupnex();
  const [draft, setDraft] = useState('');
  const [pttHeld, setPttHeld] = useState(false);
  const [psm, setPsm] = useState('');
  const [meshMode, setMeshMode] = useState(false);

  const onSend = () => {
    if (meshMode) lupnex.sendMeshText(draft);
    else lupnex.sendText(draft);
    setDraft('');
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="light" />
      <Text style={styles.title}>🐺 LUPNEX</Text>
      <Text style={styles.status}>
        {lupnex.connected ? '🟢' : '⚪'} {lupnex.status}
      </Text>
      {lupnex.connected && (
        <Text style={styles.hint}>
          {lupnex.secure
            ? `🔐 Cifrado (Noise XX) · SAS ${lupnex.sasCode} — confira nos dois aparelhos`
            : '🔓 Ainda sem cifra: aguardando handshake Noise…'}
        </Text>
      )}
      {lupnex.connected && lupnex.secure && !lupnex.sasConfirmed && (
        <Pressable style={styles.sasButton} onPress={lupnex.confirmSas}>
          <Text style={styles.buttonText}>✅ SAS {lupnex.sasCode} confere nos dois — confirmar</Text>
        </Pressable>
      )}
      {lupnex.pendingCount > 0 && (
        <Text style={styles.hint}>📤 {lupnex.pendingCount} mensagem(ns) na fila offline cifrada.</Text>
      )}
      {(pttHeld || lupnex.callState === 'in-call') && (
        <View style={styles.levelTrack}>
          <View style={[styles.levelBar, { width: `${Math.round(lupnex.audioLevel * 100)}%` }]} />
        </View>
      )}

      {!lupnex.isNativeAvailable && (
        <Text style={styles.warning}>
          Módulo nativo indisponível: abra o development build Android (Expo Go não carrega Bluetooth).
        </Text>
      )}

      {!lupnex.connected && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Aparelhos pareados</Text>
          {lupnex.devices.length === 0 ? (
            <Text style={styles.hint}>
              Nenhum aparelho pareado. Pareie os dois celulares nas configurações Bluetooth do Android e toque em Atualizar.
            </Text>
          ) : (
            lupnex.devices.map((device) => (
              <Pressable key={device.address} style={styles.device} onPress={() => void lupnex.connect(device)}>
                <Text style={styles.deviceName}>{device.name}</Text>
                <Text style={styles.deviceAddress}>{device.address}</Text>
              </Pressable>
            ))
          )}
          <View style={styles.row}>
            <Pressable style={styles.button} onPress={lupnex.refreshDevices}>
              <Text style={styles.buttonText}>Atualizar</Text>
            </Pressable>
            <Pressable style={styles.button} onPress={() => void lupnex.startServer()}>
              <Text style={styles.buttonText}>Aguardar conexão</Text>
            </Pressable>
          </View>
          <Text style={styles.sectionTitle}>Descoberta BLE</Text>
          {lupnex.discovered.length === 0 ? (
            <Text style={styles.hint}>Nenhum LUPNEX por perto ainda. Num aparelho toque em Aguardar BLE; no outro, em Procurar BLE e depois no aparelho encontrado.</Text>
          ) : (
            lupnex.discovered.map((device) => (
              <View key={device.address} style={styles.device}>
                <Text style={styles.deviceName}>{device.name} (BLE)</Text>
                <Text style={styles.deviceAddress}>{device.address} · {device.rssi} dBm</Text>
                <View style={styles.row}>
                  <Pressable style={styles.button} onPress={() => void lupnex.connectBle(device)}>
                    <Text style={styles.buttonText}>Conectar GATT</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.button, !psm && styles.disabled]}
                    disabled={!psm}
                    onPress={() => void lupnex.connectL2cap(device, Number(psm))}>
                    <Text style={styles.buttonText}>Conectar L2CAP</Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
          <TextInput
            style={styles.input}
            value={psm}
            onChangeText={(value) => setPsm(value.replace(/[^0-9]/g, ''))}
            placeholder="PSM L2CAP anunciado no outro aparelho (ex.: 129)"
            placeholderTextColor="#8a93a6"
            keyboardType="numeric"
          />
          <View style={styles.row}>
            <Pressable style={styles.button} onPress={() => void lupnex.startBleDiscovery()}>
              <Text style={styles.buttonText}>Procurar BLE</Text>
            </Pressable>
            <Pressable style={styles.button} onPress={() => void lupnex.startBleServer()}>
              <Text style={styles.buttonText}>Aguardar BLE</Text>
            </Pressable>
          </View>
        </View>
      )}

      <FlatList
        style={styles.messages}
        data={lupnex.messages}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <MessageBubble message={item} />}
        ListEmptyComponent={<Text style={styles.hint}>Sem mensagens ainda.</Text>}
      />

      <Pressable
        style={[styles.ptt, pttHeld && styles.pttHeld, !lupnex.ready && styles.disabled]}
        disabled={!lupnex.ready}
        onPressIn={() => { setPttHeld(true); void lupnex.pttPress(); }}
        onPressOut={() => { setPttHeld(false); lupnex.pttRelease(); }}>
        <Text style={styles.pttText}>
          {pttHeld ? '🎙️ Falando… solte para encerrar' : '🎙️ Segurar para falar (walkie-talkie)'}
        </Text>
      </Pressable>

      {lupnex.ready && lupnex.callState === 'idle' && (
        <Pressable style={styles.button} onPress={() => void lupnex.callInvite()}>
          <Text style={styles.buttonText}>📞 Ligar (chamada ao vivo)</Text>
        </Pressable>
      )}
      {lupnex.callState === 'calling' && <Text style={styles.hint}>📞 Chamando…</Text>}
      {lupnex.callState === 'ringing' && (
        <View style={styles.row}>
          <Pressable style={styles.button} onPress={() => void lupnex.callAccept()}>
            <Text style={styles.buttonText}>✅ Atender</Text>
          </Pressable>
          <Pressable style={styles.button} onPress={lupnex.callDecline}>
            <Text style={styles.buttonText}>❌ Recusar</Text>
          </Pressable>
        </View>
      )}
      {lupnex.callState === 'in-call' && (
        <Pressable style={styles.disconnect} onPress={lupnex.callEnd}>
          <Text style={styles.disconnectText}>📞 Encerrar chamada</Text>
        </Pressable>
      )}

      <View style={styles.row}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Mensagem de texto…"
          placeholderTextColor="#8a93a6"
          editable
          onSubmitEditing={onSend}
          returnKeyType="send"
        />
        <Pressable style={styles.button} onPress={onSend}>
          <Text style={styles.buttonText}>{meshMode ? 'Enviar mesh' : 'Enviar'}</Text>
        </Pressable>
      </View>

      <Pressable style={styles.button} onPress={() => setMeshMode((value) => !value)}>
        <Text style={styles.buttonText}>{meshMode ? '🕸️ Modo mesh ligado (toque p/ direto)' : '🕸️ Enviar via mesh'}</Text>
      </Pressable>

      {lupnex.connected && (
        <Pressable style={styles.disconnect} onPress={lupnex.disconnect}>
          <Text style={styles.disconnectText}>Desconectar{lupnex.peerName ? ` de ${lupnex.peerName}` : ''}</Text>
        </Pressable>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1117', padding: 16, paddingTop: 48, gap: 12 },
  title: { color: '#f0f6fc', fontSize: 28, fontWeight: '700' },
  status: { color: '#c9d1d9', fontSize: 15 },
  warning: { color: '#f0883e', fontSize: 14 },
  section: { gap: 8 },
  sectionTitle: { color: '#f0f6fc', fontSize: 17, fontWeight: '600' },
  hint: { color: '#8a93a6', fontSize: 14 },
  device: { backgroundColor: '#161b22', borderRadius: 10, padding: 12 },
  deviceName: { color: '#f0f6fc', fontSize: 16, fontWeight: '600' },
  deviceAddress: { color: '#8a93a6', fontSize: 13 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  button: { backgroundColor: '#1f6feb', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  buttonText: { color: '#ffffff', fontWeight: '600' },
  disabled: { opacity: 0.4 },
  messages: { flex: 1 },
  bubble: { borderRadius: 14, padding: 10, marginVertical: 4, maxWidth: '82%' },
  bubbleMine: { backgroundColor: '#1f6feb', alignSelf: 'flex-end' },
  bubblePeer: { backgroundColor: '#21262d', alignSelf: 'flex-start' },
  bubbleText: { color: '#f0f6fc' },
  bubbleTextMine: { color: '#ffffff' },
  systemMessage: { color: '#f0883e', textAlign: 'center', marginVertical: 6, fontSize: 13 },
  ptt: {
    backgroundColor: '#21262d', borderRadius: 16, paddingVertical: 18, alignItems: 'center',
    borderWidth: 1, borderColor: '#30363d',
  },
  pttHeld: { backgroundColor: '#8957e5' },
  pttText: { color: '#f0f6fc', fontWeight: '700', fontSize: 16 },
  input: {
    flex: 1, backgroundColor: '#161b22', color: '#f0f6fc', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 12, borderWidth: 1, borderColor: '#30363d',
  },
  sasButton: { backgroundColor: '#238636', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 14, alignItems: 'center' },
  levelTrack: { height: 8, backgroundColor: '#21262d', borderRadius: 4, overflow: 'hidden' },
  levelBar: { height: 8, backgroundColor: '#3fb950' },
  disconnect: { alignItems: 'center', paddingVertical: 8 },
  disconnectText: { color: '#f85149', fontWeight: '600' },
});
