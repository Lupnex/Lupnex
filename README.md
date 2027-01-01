# 🐺 LUPNEX

**Comunicação off-grid via Bluetooth: texto, walkie-talkie (PTT) e chamada de voz — sem internet, sem servidor, sem conta.**

> ⚠️ **Status honesto: tudo implementado em código, nada provado em aparelho real ainda.**
> Expo + módulo nativo ([ADR-0004](docs/adr/0004-expo-native-modules.md)) com texto cifrado Noise XX, PTT, chamada, BLE/L2CAP, mesh de texto e iOS Swift. Testes TS no host: **31/31** (também no Nitro). **Build Android debug saiu** (`BUILD SUCCESSFUL`, APK universal debug de 143.650.220 bytes; release arm64 de 21.143.043 bytes com splits/minify em `apps/mobile/lupnex-debug.apk`, gerado a partir de cópia no D: porque o E: está lento com BitLocker descriptografando). Correção dos 7 riscos da auditoria de 2027-01-01 aplicada em código e build (envio serial, CCCD, foreground service com microfone, floor-denied/burst de 30 s, permissões por necessidade, servidor cancelável, reset do decoder ADPCM) — **ainda não testada em aparelho físico**; roteiro no [plano de testes](docs/guides/TEST_PLAN.md). Teste em 2 aparelhos é o próximo passo. Scaffold Rust + Kotlin intacto como referência. 

## 🎯 O que é

App de comunicação de proximidade sem infraestrutura. Dois celulares próximos conversam direto por Bluetooth — útil em trilha, evento, obra, sítio ou qualquer lugar sem sinal. **Não é** comunicação de emergência certificada: Bluetooth pode sofrer interferência/jamming (ver [threat model](docs/threat-model.md)).

| Modo | Codec | Estado |
|---|---|---|
| 💬 Texto 1:1 | LNX1 + Noise XX E2E + SAS com trava | 🟡 Implementado e testado no host (falta 2 aparelhos) |
| 🎙️ Walkie-talkie (PTT) | IMA ADPCM 64 kbps cifrado ChaCha20-Poly1305 + floor | 🟡 Implementado, não testado em aparelho (Opus = evolução) |
| 📞 Chamada ao vivo | ADPCM cifrado full-duplex + AEC da plataforma | 🟡 Implementado, não testado em aparelho |
| 📡 Descoberta + BLE/L2CAP | scan/advertising + GATT + L2CAP CoC Android | 🟡 Implementado, não testado em aparelho |
| 🕸️ Mesh de texto | TTL + dedup + store & forward | 🟡 Lógica testada; relay real pede múltiplos enlaces |
| 🍎 iOS (BLE + áudio) | CoreBluetooth + AVAudioEngine Swift | 🟡 Código escrito, não compilado (sem Mac) |

## ⚛️ Stack decidida (31/12/2026)

- **UI e lógica em TypeScript com Expo/React Native** — Android + iOS do mesmo código, time já domina TS.
- **Development build desde o dia 1** — Expo Go não carrega módulo nativo, não serve para este projeto.
- **Módulo nativo próprio** em **Kotlin** (Android) e **Swift** (iOS): Bluetooth (RFCOMM no Android, BLE/L2CAP cross-platform), pipeline de áudio e foreground service/background. Quem fala com o hardware é sempre código nativo, porque as APIs de Bluetooth/áudio são do sistema.
- **Bytes de áudio nunca cruzam para o JavaScript.** Captura → codec → transporte → decode → reprodução ficam 100% no nativo; o JS só recebe eventos leves ("peer conectou", "mensagem chegou", nível de volume para desenhar a onda).
- **Protocolo LNX1 em TypeScript no MVP.** Rust é opcional depois, só se crypto/áudio pedirem.
- **Motion design:** Reanimated + Skia + Rive (animações na thread nativa, 60/120 fps).

Descartados: **Tauri** (só valeria se desktop fosse alvo; a ponte nativa continuaria necessária e a UI em WebView perde em motion), **Flutter** (experiência do Felipe com dependências desatualizadas/quebradas) e **Kotlin puro como app inteiro** (linguagem nova para o time e iOS viraria outro app). Detalhes e consequências no [ADR-0004](docs/adr/0004-expo-native-modules.md), que substitui o ADR-0001.

## ✅ O que já está no código

- ⚛️ **Expo** (`apps/mobile/`): pareados + descoberta BLE, chat de texto **cifrado com Noise XX + SAS**, PTT com floor control, chamada ao vivo, mesh de texto; **31 testes TS** (framing, Noise, controle/floor, mesh, ADPCM, sessão) e typecheck limpo.
- 🤖 **Módulo nativo Kotlin**: RFCOMM, BLE (scan/advertising/GATT/L2CAP CoC), motor de áudio 16 kHz ADPCM com AEC/NS/AGC da plataforma, foreground service connectedDevice+microphone.
- 🍎 **Módulo nativo Swift**: CoreBluetooth central/peripheral + AVAudioEngine voiceChat, mesmo contrato de eventos. Não compilado ainda.
- 📱 **Android scaffold** (Kotlin + Jetpack Compose, `apps/android/`): referência original do transporte, preservado sem alterações.
- 🦀 **Rust** em crates: domínio, framing LNX1, handshake **Noise XX** (`Noise_XX_25519_ChaChaPoly_SHA256`), casos de uso e persistência SQLite. Referência de protocolo/crypto; entra de novo só se necessário.
- 🖥️ **CLI TCP** (`tools/lupnex-cli`): testa o framing sem precisar de celular.
- 🔁 **CI** (GitHub Actions): rustfmt, Clippy, testes Rust e build Android.
- 📚 **Docs**: ADRs, especificação do protocolo, threat model e guias.

## ⚠️ Limitações importantes (leia antes de usar)

1. **Texto, controle e voz são E2E**: Noise XX, SAS com trava de confirmação nos dois aparelhos (sem confirmar, nada trafega — sem downgrade para texto puro), voz ADPCM cifrada com ChaCha20-Poly1305 derivada do handshake. Identidade Noise é persistente (SecureStore/Keychain) com TOFU da chave do peer.
2. Codec de voz é **IMA ADPCM 64 kbps**, não Opus: funciona sem dependência nativa nova, mas Opus daria mesma qualidade com ~1/4 do bitrate. Jitter buffer de ~240 ms com PLC simples (repete frame atenuado). Opus segue como evolução: exige libopus/MediaCodec validado por aparelho — não incluído para não quebrar o pipeline provado em build.
3. RFCOMM é **Android ↔ Android**; cross-platform é BLE GATT/L2CAP. L2CAP CoC no iOS ainda não foi integrado (GATT sim).
4. Mesh: lógica completa e testada, mas o transporte atual mantém **1 peer** — relay multi-hop real exige múltiplos enlaces simultâneos.
5. **Não use para emergência** neste estágio (jamming de RF é trivial).
6. Falta validar em **dois aparelhos físicos** e compilar Android/iOS. Ver [plano de testes](docs/guides/TEST_PLAN.md).

## 🏛️ Arquitetura

```text
┌──────────────────────────────────────────────┐
│ ⚛️ Expo / React Native (TypeScript)          │  telas, navegação, estado,
│    Reanimated + Skia + Rive                  │  lógica do app, protocolo LNX1
├──────────────────────────────────────────────┤
│ 🔌 Módulo nativo Lupnex (ponte fina)         │  eventos leves ⇄ comandos
├──────────────────────────────────────────────┤
│ 🤖 Kotlin (Android) │ 🍎 Swift (iOS)         │  Bluetooth RFCOMM/BLE-L2CAP,
│                                              │  áudio, foreground service
└──────────────────────────────────────────────┘
   bytes de áudio e socket NUNCA sobem para o JS
```

Transporte dual: Android ↔ Android via RFCOMM (MVP); Android ↔ iOS e iOS ↔ iOS via BLE/L2CAP.

## 📁 Estrutura

Atual (scaffold) e proposta pós-migração:

```text
lupnex/
├── apps/
│   ├── android/                  # 📱 scaffold Kotlin + Compose (referência)
│   └── mobile/                   # ⚛️ Expo/React Native (app atual)
│       ├── src/                  #    telas e lógica em TypeScript
│       └── modules/lupnex-native/#    módulo nativo Kotlin + Swift
├── crates/                       # 🦀 referência Rust (protocolo/crypto)
│   ├── lupnex-domain/            # 🧩 entidades e invariantes
│   ├── lupnex-protocol/          # 📡 framing LNX1
│   ├── lupnex-crypto/            # 🔐 Noise XX / ChaChaPoly (snow)
│   ├── lupnex-core/              # 🎛️ portas e casos de uso
│   └── lupnex-store/             # 💾 adapter SQLite
├── tools/lupnex-cli/             # 🖥️ harness TCP para framing
├── docs/
│   ├── adr/                      # 🏛️ decisões arquiteturais
│   ├── protocol/                 # 📡 especificação LNX1 + Noise
│   ├── guides/                   # 🧭 setup Android e plano de testes
│   └── threat-model.md           # 🛡️ modelo de ameaças
└── .github/workflows/            # 🔁 CI
```

## 🛠️ Requisitos

Para a stack decidida (Expo):

- Node.js LTS + npm
- Expo CLI / EAS para **development build** (Expo Go não serve)
- Android Studio + SDK para build Android local; Xcode (macOS) para iOS
- Dois aparelhos físicos com Bluetooth (emulador não valida Bluetooth entre aparelhos)

Para o scaffold atual: Rust stable via [rustup](https://rustup.rs/), JDK 17, Android Studio + SDK Platform 35.

## 🧪 Como rodar

### Scaffold atual (Rust + Kotlin)

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo run -p lupnex-cli -- listen 127.0.0.1:7000   # terminal 1
cargo run -p lupnex-cli -- send 127.0.0.1:7000 "mensagem de teste"  # terminal 2
```

> O harness transmite frames LNX1 **sem criptografia** — serve só para testar framing.

Android atual: abra `apps/android/` no Android Studio e execute em **aparelho físico**, com os dois aparelhos previamente pareados. Guia: [docs/guides/ANDROID_SETUP.md](docs/guides/ANDROID_SETUP.md).

### Expo (app atual)

```bash
cd apps/mobile
bun install            # ou npm install
bun test               # protocolo LNX1
bun run typecheck
bun run android        # development build em aparelho físico
bun start              # expo start --dev-client
```

## 🔐 Segurança (resumo)

- 🎯 Meta: E2E por padrão com **Noise XX**, sem servidor/conta/telefone; identidade = par de chaves; verificação por SAS de 6 dígitos ou QR.
- 🕵️ Pseudônimo rotativo no advertising (roadmap BLE) — nunca broadcast do nickname real.
- 🚫 Sem permissão de localização (`neverForLocation`).
- ✅ E2E ativo no app: texto/controle/voz cifrados, SAS com trava, identidade persistente + TOFU, fila offline e histórico locais, reconexão com backoff. Modelo completo: [docs/threat-model.md](docs/threat-model.md) e [SECURITY.md](SECURITY.md).

## 🗓️ Roadmap

| Marco | Entrega | Estado |
|---|---|---|
| 0 | Scaffold, docs, CI, framing | 🟡 Incluído — falta teste em aparelho |
| 1 | ⚛️ Migração para Expo + módulo nativo (texto RFCOMM) | 🟡 Feita — falta validar em 2 aparelhos |
| 2 | Noise XX + SAS com trava no transporte | 🟡 Feito — falta validar em 2 aparelhos |
| 3 | 🎙️ PTT cifrado, floor control e jitter/PLC (Opus = evolução) | 🟡 Feito sem Opus — falta medir em aparelho |
| 4 | 📞 Chamada full-duplex cifrada + AEC | 🟡 Feito — falta validar em 2 aparelhos |
| 5 | 🕸️ Mesh de texto (UI + relay; multi-enlace pendente) | 🟡 Parcial — transporte mantém 1 peer |
| 6 | 🍎 BLE/L2CAP + iOS | 🟡 Android feito; iOS escrito, não compilado (sem Mac) |

Consulte [docs/adr/](docs/adr/) antes de alterar decisões estruturais e [docs/guides/TEST_PLAN.md](docs/guides/TEST_PLAN.md) para critérios de validação.

## 🤝 Contribuindo

GitHub Flow, Conventional Commits em inglês, squash merge. Detalhes em [CONTRIBUTING.md](CONTRIBUTING.md).

## 📄 Licença

MIT — veja [LICENSE](LICENSE).
