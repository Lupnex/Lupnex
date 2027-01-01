# Protocolo LNX1 — versão 1

## Enquadramento

LNX1 é um framing binário para streams confiáveis. O transporte pode dividir ou agrupar bytes arbitrariamente; o receptor deve primeiro ler 8 bytes de header e depois exatamente o número anunciado em `len`.

## Header (8 bytes)

| Offset | Campo | Tamanho | Codificação |
|---:|---|---:|---|
| 0 | `ver` + `type` | 1 byte | nibble alto = versão (1); baixo = tipo |
| 1 | `flags` | 1 byte | bitset |
| 2 | `ttl` | 1 byte | inteiro sem sinal |
| 3 | `stream_id` | 1 byte | inteiro sem sinal |
| 4–5 | `seq` | 2 bytes | u16 little-endian |
| 6–7 | `len` | 2 bytes | u16 little-endian |

O payload tem `len` bytes. O máximo teórico do campo é 65.535 bytes; o shell Android deste protótipo impõe limite local de 16 KiB.

## Tipos implementados no codec Rust

| Valor | Tipo | Uso previsto |
|---:|---|---|
| 1 | TEXT | UTF-8 neste protótipo |
| 2 | AUDIO | reservado |
| 3 | CTRL | sinalização |
| 4 | ACK | confirmação |
| 5 | RELAY | encaminhamento futuro |

## Flags

| Bit | Nome | Significado |
|---:|---|---|
| 0 | ENCRYPTED | payload cifrado em camada superior |
| 1 | NEEDS_ACK | requer confirmação de aplicação |
| 2 | LAST_FRAGMENT | fragmento final |
| 3 | PRIORITY | prioridade elevada |

## Regras

- Versão desconhecida deve ser rejeitada.
- Tipo desconhecido deve ser rejeitado pelo parser estrito desta versão.
- O tamanho real deve ser exatamente `8 + len` para a função `Frame::decode`.
- `seq` é u16 e pode dar wrap; comparação wrap-aware ainda deve ser implementada onde a janela de sequência for usada.
- `ttl=0` significa descarte ao adicionar relay/mesh; o codec não altera TTL.
- Texto é UTF-8 e payload inválido deve ser rejeitado pelo consumidor.
- O framing não cifra por si só. Noise/AEAD deve encapsular o frame antes do transporte quando a integração estiver pronta.

## Compatibilidade

O Kotlin `LnxFrameCodec` espelha o header e os limites usados pelo app Android. Mudanças nesse codec exigem teste de paridade Rust/Kotlin.

## Extensões implementadas no app Expo

- CTRL (stream 0): JSON `floor-request/grant/denied/release`,
  `call-invite/accept/decline/end`, `noise-handshake`, `ack`.
- AUDIO (stream 2, flag PRIORITY): IMA ADPCM 16 kHz mono, frame de 20 ms =
  160 bytes. Codec de etapa; Opus é evolução planejada.
- RELAY (stream 1): envelope JSON `{origin, sequence, ttl, inner(base64)}`
  para mesh de texto com dedup e store-and-forward.
- TEXT com flag ENCRYPTED: payload é ciphertext Noise XX.
