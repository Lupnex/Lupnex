# Threat model inicial

## Ativos

- Conteúdo de mensagens.
- Identidade/continuidade do peer.
- Disponibilidade da sessão.
- Metadados de proximidade e tráfego.

## Adversários considerados

- Observador próximo capaz de receber tráfego de rádio.
- Terceiro tentando conectar-se ou personificar um peer.
- Aparelho comprometido ou usuário que instala build adulterado.
- Interferência acidental ou deliberada no espectro.

## Controles existentes

- Android exige pareamento Bluetooth e usa RFCOMM seguro do sistema.
- App Expo com Noise XX integrado: texto/controle/voz E2E, SAS com trava, sem downgrade.
- Identidade persistente (SecureStore/Keychain) + TOFU com alerta de troca de chave.
- Parser LNX1 valida versão, tipo e comprimento; payload limitado a 16 KiB.

## Riscos não resolvidos

| Ameaça | Situação |
|---|---|
| Eavesdropping no app | E2E Noise XX (texto/controle/voz); metadados de proximidade seguem visíveis |
| MITM / peer falso | SAS com trava + TOFU; depende de o usuário conferir o código |
| Tracking por rádio | Pseudônimo rotativo ainda não implementado |
| Jamming / DoS | Não mitigado; Bluetooth pode ser bloqueado |
| Replay / duplicação | Contadores AEAD do Noise/ChaCha rejeitam replay fora de ordem; janela formal pendente de revisão |
| Roubo do aparelho | Identidade no SecureStore/Keychain; histórico local sem cifra em repouso |
| Relay / wormhole | Não resolvido |

## Não objetivos

O LUPNEX não promete disponibilidade em desastre, anonimato forte, distância confiável entre peers ou segurança contra aparelho comprometido.

## Gates antes de beta público

1. ✅ Noise integrado com SAS confirmado antes de conversar.
2. ✅ Identidade persistida no SecureStore/Keychain com TOFU.
3. Fazer revisão externa do protocolo e do fluxo de identidade.
4. Testar em 2 aparelhos: reconexão, replay, payload malformado, DoS e limites de memória.
5. Publicar uma política de privacidade e retenção coerente com o comportamento real do app.
