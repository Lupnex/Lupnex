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

- Android exige pareamento Bluetooth e usa RFCOMM seguro do sistema neste protótipo.
- Rust possui implementação Noise XX isolada, ainda sem integração com Android.
- Parser LNX1 valida versão, tipo e comprimento.
- O app limita payload recebido a 16 KiB.

## Riscos não resolvidos

| Ameaça | Situação |
|---|---|
| Eavesdropping no app Android | Sem E2E; depende da segurança de enlace do Bluetooth |
| MITM / peer falso | Pareamento ajuda, mas não há SAS no app |
| Tracking por rádio | Pseudônimo rotativo ainda não implementado |
| Jamming / DoS | Não mitigado; Bluetooth pode ser bloqueado |
| Replay / duplicação | Sequência existe no frame; janela anti-replay ainda não está implementada |
| Roubo do aparelho | Proteção de dados locais e keystore ainda não implementados |
| Relay / wormhole | Não resolvido |

## Não objetivos

O LUPNEX não promete disponibilidade em desastre, anonimato forte, distância confiável entre peers ou segurança contra aparelho comprometido.

## Gates antes de beta público

1. Integrar Noise no transporte móvel e confirmar SAS antes de confiar no peer.
2. Persistir e proteger identidade/chaves usando Keystore.
3. Fazer revisão externa do protocolo e do fluxo de identidade.
4. Testar reconexão, replay, payload malformado, DoS e limites de memória.
5. Publicar uma política de privacidade e retenção coerente com o comportamento real do app.
