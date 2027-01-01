# Política de segurança

Este repositório é um protótipo em desenvolvimento. Não o trate como canal seguro ou ferramenta de emergência.

## Situação atual

- O app Expo integra Noise XX (TypeScript, @noble): texto, controle e voz são cifrados ponta a ponta, com SAS de 6 dígitos e trava de confirmação — sem confirmar, nada trafega e texto puro é recusado (sem downgrade).
- Identidade Noise persistente no SecureStore (Keystore/Keychain), TOFU da chave estática do peer com alerta de mudança, histórico e fila offline locais.
- O crate Rust `lupnex-crypto` segue como referência de protocolo.
- Ainda não resolvidos: rotação de pseudônimo no advertising, revisão externa, teste em aparelhos físicos e compilação iOS.

## Reportar vulnerabilidade

Abra um canal privado com os mantenedores do projeto antes de divulgar publicamente. Inclua versão/commit, impacto, passos mínimos de reprodução e uma mitigação sugerida, quando possível.

## Regras

- Não prometa resistência a jamming, relay/wormhole ou análise de tráfego.
- Não registre payloads ou segredos em logs.
- Não reduza nem remova tags AEAD para economizar largura de banda.
- Toda mudança no protocolo ou handshake exige testes e revisão de segurança.
