# Plano de testes

## Automatizados (host)

- [x] `bun test` em `apps/mobile` — 28 testes (26 + 2 de floor-denied/burst): framing LNX1, Noise XX/SAS, controle/floor, mesh, ADPCM, sessão E2E em processo.
- [x] `bun run typecheck` em `apps/mobile` — `tsc --noEmit` limpo.
- [x] Build Android debug (prebuild + `gradlew assembleDebug` no D:, 273 tasks, APK 143.649.385 bytes).
- [x] Correção dos 7 riscos da auditoria (2027-01-01): `bun test` 28/28, typecheck limpo, `gradlew assembleDebug` no D: `BUILD SUCCESSFUL` (48 s incremental, 31 tasks executadas), APK 143.720.870 bytes sincronizado para `apps/mobile/lupnex-debug.apk` com hash conferido. Manifesto mesclado conferido (`ACCESS_FINE_LOCATION` com `maxSdkVersion=30`, `foregroundServiceType=connectedDevice|microphone`).

- [ ] `cargo fmt --all -- --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] Testes de round-trip e payload inválido LNX1.
- [x] Handshake Noise XX, igualdade do SAS e cifra/decifra (TS, em processo).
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

## Hardware-in-the-loop (novos modos)

- [ ] Handshake Noise entre 2 aparelhos; SAS igual nas duas telas; texto cifrado chega.
- [ ] PTT: segurar/falar/soltar nos dois sentidos; latência boca-ouvido percebida; canal ocupado negado.
- [ ] Chamada: convite/aceite/recusa/fim; eco com alto-falante (AEC); background.
- [ ] BLE: descoberta sem pareamento prévio; conexão GATT; L2CAP Android 10+.
- [ ] iOS: build no Mac, descoberta BLE Android↔iOS, PTT/chamada.

## Hardware-in-the-loop (correções da auditoria 2027-01-01)

Nada disto foi testado em aparelho físico ainda — é o roteiro para validar:

- [ ] Ordem de envio: 50 mensagens rápidas + PTT em seguida, sem reordenação/perda (RFCOMM e BLE).
- [ ] BLE: um lado "Aguardar BLE", outro "Procurar BLE" → conectar; "conectado" só aparece após a assinatura CCCD; primeira mensagem logo após conectar chega.
- [ ] BLE: mensagem longa (vários chunks GATT) chega inteira; desligar o Bluetooth no meio gera erro visível, sem travar.
- [ ] PTT em background (app minimizado) continua capturando com a notificação de microfone; peer desligando encerra captura e notificação.
- [ ] PTT simultâneo nos dois: quem perde o floor para de transmitir na hora; segurar > 30 s encerra o burst sozinho.
- [ ] Permissões: negar `BLUETOOTH_ADVERTISE` e ainda conectar via RFCOMM pareado; negar notificações e conectar mesmo assim; Android < 12 pede localização no scan BLE e microfone no PTT.
- [ ] "Aguardar conexão"/"Aguardar BLE" + Desconectar destrava sem fechar o app; Bluetooth desligado mostra erro claro em vez de travar.
- [ ] PTT em bursts curtos repetidos sem chiado/estado vazando de um burst para o outro.

## Roteiro HIL — fechamento 2027-01-01 (2 Androids)

- [ ] Conectar sem confirmar SAS: texto fica na fila, PTT/chamada bloqueados.
- [ ] SAS igual nos dois; confirmar nos dois; fila offline sai cifrada.
- [ ] PTT e chamada com voz cifrada nos dois sentidos; nível de áudio mexe na tela.
- [ ] Desligar Bluetooth no meio: reconexão automática com backoff ao religar.
- [ ] Fechar/reabrir app: histórico e fila persistem; identidade é a mesma (SAS/TOFU sem alerta).
- [ ] L2CAP: anotar PSM do lado que aguarda, conectar pelo campo PSM no outro.
- [ ] Mesh: enviar via mesh com sessão confirmada; relay com terceiro aparelho quando houver multi-enlace.
- [ ] iOS (precisa Mac): compilar, BLE Android↔iOS, voz cifrada, background.
- [x] Fechamento 2027-01-01: `bun test` 31/31, typecheck e lint limpos (local e Nitro); `assembleDebug assembleRelease` no D: BUILD SUCCESSFUL (502 tasks); splits por ABI: debug arm64 47.191.298 B, release arm64 21.143.043 B (minify/shrink), universal debug 143.650.220 B. Assinatura release = debug do template (sem keystore de loja).
