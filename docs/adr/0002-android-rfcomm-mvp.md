# ADR-0002 — RFCOMM para texto Android ↔ Android no protótipo

- Status: Accepted for MVP prototype
- Data: 2026-12-31

## Contexto

RFCOMM permite validar comunicação Android ↔ Android sem depender de BLE peripheral advertising em todos os aparelhos. iOS não participa desse transporte.

## Decisão

O protótipo Android usa RFCOMM seguro do sistema (`createRfcommSocketToServiceRecord`) entre dispositivos previamente pareados. A descoberta automática e o transporte cross-platform ficam fora deste incremento.

## Consequências

- Fluxo simples para provar troca de mensagens em dois aparelhos.
- Usuário precisa parear manualmente nas configurações.
- A segurança de enlace Bluetooth não substitui autenticação ponta a ponta via Noise.
- Integração Noise e validação SAS são bloqueadores antes de declarar confidencialidade E2E.
