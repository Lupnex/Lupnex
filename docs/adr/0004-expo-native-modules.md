# ADR-0004 — Expo/React Native + módulo nativo próprio

- Status: Accepted
- Data: 2026-12-31
- Decisores: Felipe (time Lupnex)
- Substitui: ADR-0001 (core Rust + shells nativos)

## Contexto

O Lupnex precisa de Bluetooth (RFCOMM/BLE) e áudio em tempo real. Essas APIs são do sistema operacional e só são expostas ao código nativo da plataforma: Kotlin no Android, Swift no iOS. Nenhum framework multiplataforma escapa de uma ponte nativa para esse caminho quente.

O time já domina TypeScript. O scaffold inicial (Rust + Kotlin/Compose) nunca foi compilado, o app Android não usa o core Rust e a ponte UniFFI não foi construída. Aprender Kotlin como linguagem do app inteiro atrasaria o produto e deixaria o iOS como um segundo app.

## Opções

A. **Expo/React Native + módulo nativo próprio** (Kotlin/Swift só na ponte de Bluetooth/áudio).
B. Kotlin puro Android-first (app inteiro nativo; iOS depois, separado).
C. Tauri 2 (TypeScript em WebView + Rust; plugin nativo Kotlin/Swift mesmo assim).
D. Flutter (plugins/código nativo).
E. Manter o ADR-0001 (Rust core + shells Kotlin/Swift, ponte UniFFI).

## Decisão

Opção A, fechada em 31/12/2026:

- UI e lógica em **TypeScript com Expo/React Native**, Android + iOS do mesmo código.
- **Development build desde o dia 1** — Expo Go não carrega módulo nativo.
- **Módulo nativo próprio** em Kotlin (Android) e Swift (iOS): Bluetooth (RFCOMM no Android, BLE/L2CAP cross-platform), pipeline de áudio e foreground service/background.
- **Bytes de áudio nunca cruzam para o JavaScript.** Captura → codec → transporte → decode → reprodução ficam 100% no nativo; o JS só recebe eventos leves (peer conectou, mensagem chegou, nível de volume).
- **Protocolo LNX1 em TypeScript no MVP.** Rust volta só se crypto/áudio pedirem, atrás da mesma ponte nativa.
- **Motion design:** Reanimated + Skia + Rive, animações na thread nativa.

Descartadas: Tauri (só valeria se desktop fosse alvo; UI em WebView perde em motion e a ponte nativa continuaria necessária), Flutter (experiência do Felipe com dependências desatualizadas/quebradas em projeto anterior) e Kotlin puro como app inteiro.

## Consequências

- Velocidade de desenvolvimento na linguagem que o time domina; iOS entra sem reescrever o app.
- Performance de Bluetooth/áudio igual à de app nativo, desde que a fronteira seja respeitada: frame de voz nunca passa pelo JS.
- O time mantém um módulo nativo pequeno e próprio, em vez de depender de biblioteca Bluetooth de terceiros (risco de abandono/desatualização).
- O scaffold Rust+Kotlin vira referência (framing LNX1, Noise XX, transporte RFCOMM) para portar, não código final. Nada é apagado.
- Build exige development build/EAS e aparelhos físicos para validar Bluetooth; emulador não serve.
- Push do repositório pausado até a migração ser organizada.

## Revisão

Revisar se o módulo nativo virar gargalo de manutenção ou se crypto/áudio exigirem o núcleo Rust — nesse caso o Rust entra atrás da ponte, sem trocar a UI.
