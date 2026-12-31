# 🐺 LUPNEX

**Comunicação off-grid via Bluetooth: texto, walkie-talkie (PTT) e chamada de voz — sem internet, sem servidor, sem conta.**

> ⚠️ **Status honesto: protótipo MVP inicial, ainda não compilado/testado em aparelho real.**
> O que existe hoje é uma base de desenvolvimento: chat de texto Android ↔ Android por Bluetooth Classic (RFCOMM) e um core em Rust com protocolo, criptografia e persistência. PTT, chamada, BLE/iOS e mesh são roadmap, não funcionalidade pronta.

## 🎯 O que é

App Android-first de comunicação de proximidade sem infraestrutura. Dois celulares próximos conversam direto por Bluetooth — útil em trilha, evento, obra, sítio ou qualquer lugar sem sinal. **Não é** comunicação de emergência certificada: Bluetooth pode sofrer interferência/jamming (ver [threat model](docs/threat-model.md)).

| Modo | Codec | Estado |
|---|---|---|
| 💬 Texto 1:1 | CBOR / frame LNX1 | 🟡 Implementação inicial (Android RFCOMM) |
| 🎙️ Walkie-talkie (PTT) | Opus 8–16 kbps | 🔴 Pendente |
| 📞 Chamada ao vivo | Opus 24–32 kbps + AEC | 🔴 Pendente |
| 🕸️ Mesh de texto | TTL + store & forward | 🔴 Pendente (roadmap) |
| 🍎 iOS (BLE/L2CAP) | — | 🔴 Pendente (roadmap) |

## ✅ O que já está no código

- 📱 **Android** (Kotlin + Jetpack Compose): lista aparelhos pareados, abre servidor RFCOMM, conecta a um par e troca texto usando o frame LNX1.
- 🦀 **Rust core** em crates: domínio, framing LNX1, handshake **Noise XX** (`Noise_XX_25519_ChaChaPoly_SHA256`), casos de uso e persistência SQLite.
- 🖥️ **CLI TCP** (`tools/lupnex-cli`): testa o framing sem precisar de celular.
- 🔁 **CI** (GitHub Actions): rustfmt, Clippy, testes Rust e build Android.
- 📚 **Docs**: ADRs, especificação do protocolo, threat model e guias.

## ⚠️ Limitações importantes (leia antes de usar)

1. O app Android **ainda não usa o core Rust nem o Noise XX** — a integração via UniFFI/JNI é pendente. Hoje o chat usa o pareamento/segurança de enlace do Bluetooth Classic; isso **não é criptografia ponta a ponta do app**.
2. Sem PTT/áudio ainda: nada de Opus, jitter buffer, AEC ou foreground service de áudio.
3. RFCOMM é caminho **Android ↔ Android**. iOS não fala Bluetooth Classic com terceiros; cross-platform exige BLE GATT + L2CAP CoC (roadmap).
4. Sem descoberta automática neste corte: pareie os dois aparelhos nas configurações do Android antes.
5. **Não use para emergência nem informação sensível** neste estágio.
6. O código **não foi compilado** no ambiente onde foi gerado (sem Rust/Android SDK lá). Primeira tarefa do ciclo 0: `cargo test` + build Android + teste em dois aparelhos físicos.

## 🏛️ Arquitetura

Clean Architecture proporcional: **Rust core + shells nativos**. O áudio (quando vier) nunca cruza a fronteira da linguagem por frame — captura → encode → crypto → transporte → decode → playout dentro do Rust; Kotlin/Swift cuidam de UI e handles.

Transporte dual planejado: Android ↔ Android via RFCOMM (MVP); Android ↔ iOS e iOS ↔ iOS via BLE/L2CAP.

## 📁 Estrutura do monorepo

```text
lupnex/
├── apps/android/                 # 📱 Kotlin + Compose + RFCOMM
├── crates/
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

- Rust stable via [rustup](https://rustup.rs/) (toolchain fixada em `rust-toolchain.toml`)
- JDK 17
- Android Studio recente + Android SDK Platform 35
- Gradle 8.10.2 (ou o integrado ao Android Studio)
- Dois aparelhos Android com Bluetooth Classic, previamente pareados

## 🧪 Rodar os testes Rust

Na raiz do repositório:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## 🖥️ Rodar o harness TCP (sem celular)

Terminal 1:

```bash
cargo run -p lupnex-cli -- listen 127.0.0.1:7000
```

Terminal 2:

```bash
cargo run -p lupnex-cli -- send 127.0.0.1:7000 "mensagem de teste"
```

> O harness transmite frames LNX1 **sem criptografia** — serve só para testar framing. O crate `lupnex-crypto` demonstra o Noise XX separadamente; a composição segura no CLI ainda é pendente.

## 📱 Rodar o Android

Abra `apps/android/` no Android Studio, aguarde a sincronização Gradle e execute o módulo `app` em **aparelho físico** (emulador não valida Bluetooth Classic entre aparelhos).

1. Pareie os dois aparelhos nas configurações de Bluetooth do Android.
2. Instale o app nos dois.
3. No aparelho que vai receber, toque em **Aguardar conexão**.
4. No outro, atualize a lista de pareados e toque no aparelho correspondente.
5. Envie uma mensagem de texto.

O servidor aceita uma conexão por vez; para novas conexões, toque novamente em **Aguardar conexão**. Guia detalhado: [docs/guides/ANDROID_SETUP.md](docs/guides/ANDROID_SETUP.md).

## 🔐 Segurança (resumo)

- 🎯 Meta: E2E por padrão com **Noise XX**, sem servidor/conta/telefone; identidade = par de chaves; verificação por SAS de 6 dígitos ou QR.
- 🕵️ Pseudônimo rotativo no advertising (roadmap BLE) — nunca broadcast do nickname real.
- 🚫 Sem permissão de localização (`neverForLocation`).
- ⚠️ **Hoje** o app Android ainda não tem E2E (ver Limitações). Modelo completo: [docs/threat-model.md](docs/threat-model.md) e [SECURITY.md](SECURITY.md).

## 🗓️ Roadmap

| Marco | Entrega | Estado |
|---|---|---|
| 0 | Workspace, docs, CI, framing, app Android básico | 🟡 Incluído — falta compilar/testar |
| 1 | Noise XX + SAS no transporte Android via UniFFI/JNI | 🔴 Pendente |
| 2 | Persistência local no Android + UX de identidade/pareamento | 🔴 Pendente |
| 3 | 🎙️ PTT com Opus, floor control e jitter buffer medido | 🔴 Pendente |
| 4 | 📞 Chamada full-duplex + AEC | 🔴 Pendente |
| 5 | 🕸️ Mesh de texto | 🔴 Pendente |
| 6 | 🍎 BLE/L2CAP + iOS | 🔴 Pendente |

Consulte [docs/adr/](docs/adr/) antes de alterar decisões estruturais e [docs/guides/TEST_PLAN.md](docs/guides/TEST_PLAN.md) para critérios de validação.

## 🤝 Contribuindo

GitHub Flow, Conventional Commits em inglês, squash merge. Detalhes em [CONTRIBUTING.md](CONTRIBUTING.md).

## 📄 Licença

MIT — veja [LICENSE](LICENSE).
