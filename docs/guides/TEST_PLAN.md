# Plano de testes

## Automatizados (host)

- [ ] `cargo fmt --all -- --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] Testes de round-trip e payload inválido LNX1.
- [ ] Handshake Noise XX, igualdade do SAS e cifra/decifra.
- [ ] Persistência SQLite in-memory.
- [ ] Testes Kotlin de round-trip UTF-8 e frame truncado.

## Hardware-in-the-loop (Android)

Registrar aparelho A/B, versão Android, distância, interferência observada e resultado:

- [ ] A aguarda conexão; B conecta.
- [ ] B aguarda conexão; A conecta.
- [ ] Mensagem curta ASCII em ambas as direções.
- [ ] Mensagem UTF-8 com acentos e emoji.
- [ ] Mensagem no limite do payload aceito.
- [ ] Desconexão durante envio.
- [ ] Fechar e reabrir o app; reconectar.
- [ ] Repetir 50 mensagens para observar travamentos/perda.

## Critérios de aceite do protótipo

- Conexão RFCOMM estabelecida entre dois Androids pareados.
- Mensagens LNX1 completas chegam sem truncamento em ambos os sentidos.
- Erros de conexão são apresentados sem crash.
- Não afirmar confidencialidade E2E, PTT ou suporte iOS.

## Medições futuras

- Tempo de conexão p50/p95.
- Latência de mensagem p50/p95.
- Consumo de bateria idle e conectado.
- Estabilidade em diferentes fabricantes/versões Android.
- Para PTT: latência boca-ouvido, jitter, PLC, CPU, térmico e consumo.
