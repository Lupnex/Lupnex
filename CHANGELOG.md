# Changelog

## [Unreleased]

### Fixed
- Rust: cargo fmt aplicado, mut desnecessario removido e chave estatica local gerada no handshake Noise XX (sem ela o teste falhava com Prereq(LocalPrivateKey)).
- CI: GIT_DEFAULT_HASH=sha256 nos steps de checkout (repo SHA-256; actions/checkout v4 inicializava SHA-1 e o fetch falhava).

### Added
- Segurança fechada: sem downgrade (texto/controle em claro recusados), SAS com trava de confirmação, controle autenticado dentro do Noise, voz E2E ChaCha20-Poly1305 (Android Kotlin + iOS Swift), identidade Noise persistente (SecureStore/Keychain) com TOFU.
- Reconexão automática com backoff, histórico e fila offline persistidos, L2CAP acessível pela UI (PSM), nível de áudio na tela, mesh pela UI, audio focus/modo comunicação/roteamento, jitter ~240 ms com PLC.
- CI do mobile (lint Biome + typecheck + testes), `eas.json`, plugin de release enxuto (minify/shrink/splits por ABI; assinatura de loja depende de keystore do mantenedor).
- 31 testes TS no host.

### Added
- App Expo em `apps/mobile/` (TypeScript): aparelhos pareados, chat de texto, PTT preparado.
- Protocolo LNX1 em TypeScript com testes de paridade Rust/Kotlin.
- Módulo nativo `lupnex-native` (Kotlin): RFCOMM portado do scaffold + foreground service.

- Noise XX em TypeScript (@noble) + SAS, texto E2E, sessão testável.
- PTT nativo Kotlin (AudioRecord/Track 16 kHz, IMA ADPCM, floor control) e chamada full-duplex com AEC/NS/AGC da plataforma.
- BLE Android: descoberta scan+advertising, GATT e L2CAP CoC; mesh de texto (TTL/dedup/store-and-forward).
- iOS Swift: CoreBluetooth + AVAudioEngine (não compilado, sem Mac).
- 28 testes TS no host, typecheck limpo.

### Fixed
- Rust: cargo fmt aplicado, mut desnecessario removido e chave estatica local gerada no handshake Noise XX (sem ela o teste falhava com Prereq(LocalPrivateKey)).
- Auditoria 2027-01-01 (7 riscos prioritários, código + build; **não testado em aparelho físico**):
  1. Envio serial com ordem no RFCOMM e no BLE/L2CAP (fila de uma thread só por transporte).
  2. BLE só emite "conectado" após o CCCD: servidor aguarda a assinatura do cliente e cliente aguarda a confirmação da escrita do CCCD; controle de fluxo GATT conferindo retorno e confirmação de cada chunk (write com resposta/notify), sem descarte silencioso; dica da UI corrigida (um lado "Aguardar BLE", outro procura/conecta).
  3. Foreground service sobe com tipo `microphone` ao capturar (PTT/chamada) e para quando o peer cai, não só no disconnect manual.
  4. PTT para a captura ao receber `floor-denied` (e ao perder o desempate) e impõe burst máximo de 30 s no JS e como backstop nativo.
  5. Permissões por necessidade: `POST_NOTIFICATIONS` em runtime (negar não bloqueia), Android < 12 pede `RECORD_AUDIO`/localização (scan BLE) quando necessário, negar `BLUETOOTH_ADVERTISE` não bloqueia o RFCOMM.
  6. Servidor RFCOMM e L2CAP canceláveis (server socket guardado, `disconnect()` destrava o `accept()`); Bluetooth desligado/adapter ausente tratados no connect/server/discovery.
  7. Decoder ADPCM reseta a cada burst de PTT (flag `BURST_START` no primeiro frame + silêncio > 300 ms), igual ao encoder.

### Not included
- Opus (ADPCM cifrado é a etapa atual), L2CAP iOS, relay mesh multi-enlace simultâneo, compilação iOS (sem Mac), teste em aparelho físico.

## [0.1.0] - 2026-12-31

### Added
- Workspace Rust com domínio, framing LNX1, Noise XX, casos de uso e SQLite.
- App Android inicial com chat texto por Bluetooth Classic RFCOMM.
- CLI TCP para exercitar framing fora do celular.
- Documentação de arquitetura, protocolo, threat model e CI.

### Not included
- Integração do Noise com o app Android, PTT/Opus, BLE/L2CAP, iOS e mesh.
