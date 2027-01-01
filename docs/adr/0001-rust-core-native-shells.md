# ADR-0001 — Core Rust e shell Android nativo

- Status: Superseded by ADR-0004 (Expo/React Native + módulo nativo próprio) em 2026-12-31 — conteúdo preservado como registro histórico
- Data: 2026-12-31
- Decisores: time Lupnex

## Contexto

O produto exige framing e criptografia consistentes, além de um caminho futuro para áudio em tempo real. A UI Android precisa acessar APIs Bluetooth e áudio nativas. O primeiro corte precisa ser verificável em etapas pequenas.

## Opções

A. Core Rust + shells Kotlin/Swift.
B. Kotlin puro Android-first.
C. React Native com módulos nativos.
D. Flutter com plugins/código nativo.

## Decisão

Manter Rust como núcleo de domínio/protocolo/criptografia e Kotlin/Compose como shell Android. iOS fica fora do MVP. Nesta primeira entrega, o app Android implementa RFCOMM diretamente como spike funcional de texto; a ponte UniFFI ainda precisa ser feita.

## Consequências

- Reuso e testes host-side para protocolo/crypto.
- Mais complexidade de toolchain e integração.
- Existe temporariamente um espelho Kotlin do framing; os testes de paridade precisam impedir divergência.
- O app não deve ser anunciado como E2E enquanto Noise não estiver integrado e testado no transporte móvel.

## Revisão

Revisar após um spike real de UniFFI e antes de iniciar o PTT. Caso o time não consiga integrar o core em um ciclo, avaliar um MVP Kotlin-only com plano explícito de migração.
