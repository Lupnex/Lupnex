# ⚛️ LUPNEX Mobile (Expo)

App Expo/React Native do LUPNEX: texto cifrado Noise XX + SAS, walkie-talkie
PTT, chamada ao vivo, descoberta BLE, mesh de texto. Áudio 100% nativo
(Kotlin/Swift), bytes de voz nunca cruzam para o JS.

## Rodar (development build — Expo Go não serve)

```bash
bun install        # ou npm install
bun run android    # expo run:android em aparelho físico
bun start          # expo start --dev-client
```

## Testes e tipos

```bash
bun test           # 26 testes: LNX1, Noise, controle, mesh, ADPCM, sessão
bun run typecheck  # tsc --noEmit
```

## Estrutura

- `src/protocol/` — framing LNX1, controle (floor/chamada), mesh, ADPCM + testes
- `src/crypto/noise.ts` — Noise XX 25519/ChaChaPoly/SHA256 (@noble) + SAS
- `src/session/lupnexSession.ts` — handshake, texto E2E, relay, store-and-forward
- `src/screens/HomeScreen.tsx` — pareados, descoberta BLE, chat, PTT, chamada
- `src/hooks/useLupnex.ts` — estado/permissões/eventos, floor e sinalização
- `modules/lupnex-native/` — Kotlin (RFCOMM, BLE/L2CAP, áudio ADPCM+AEC,
  foreground service) e Swift (CoreBluetooth + AVAudioEngine, não compilado)

Status honesto e roadmap no [README da raiz](../../README.md).
