# Política de segurança

Este repositório é um protótipo em desenvolvimento. Não o trate como canal seguro ou ferramenta de emergência.

## Situação atual

- O crate Rust `lupnex-crypto` implementa uma sessão Noise XX de demonstração para streams `Read + Write`.
- O app Android ainda não integra esse crate. Seu transporte RFCOMM depende do pareamento e da criptografia de enlace Bluetooth fornecida pelo sistema, sem garantia de proteção ponta a ponta entre aplicações.
- Identidades persistentes, rotação de pseudônimos, SAS confirmado pelo usuário e proteção de dados locais no Android ainda não estão implementados.

## Reportar vulnerabilidade

Abra um canal privado com os mantenedores do projeto antes de divulgar publicamente. Inclua versão/commit, impacto, passos mínimos de reprodução e uma mitigação sugerida, quando possível.

## Regras

- Não prometa resistência a jamming, relay/wormhole ou análise de tráfego.
- Não registre payloads ou segredos em logs.
- Não reduza nem remova tags AEAD para economizar largura de banda.
- Toda mudança no protocolo ou handshake exige testes e revisão de segurança.
