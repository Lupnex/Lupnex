# Noise XX — estado atual

O crate `lupnex-crypto` usa o padrão `Noise_XX_25519_ChaChaPoly_SHA256` via `snow` e executa os três voos sobre um stream `Read + Write`, com prefixo u16 big-endian para delimitar cada mensagem de handshake.

Após o handshake, `NoiseSession::encrypt` e `decrypt` usam a cifra autenticada fornecida pelo Noise. `sas_code()` deriva seis dígitos do handshake hash para comparação visual.

**Limitações:** o crate não persiste chaves estáticas, não implementa trust-on-first-use, não confirma SAS em UI, não faz rotação de identidade e ainda não está ligado ao Android nem ao CLI. A API precisa de revisão de segurança e testes de interoperabilidade antes de uso real. Não trate o código SAS isoladamente como autenticação concluída: os dois usuários precisam compará-lo por um canal confiável.

## Integração no app Expo (31/12/2026)

`apps/mobile/src/crypto/noise.ts` implementa o mesmo padrão em TypeScript
(primitivas @noble), com handshake transportado em frames CTRL
(`noise-handshake` passos 1–3) e texto cifrado com flag ENCRYPTED.
SAS de 6 dígitos aparece na tela dos dois aparelhos para conferência manual.
Testado em processo (handshake, SAS igual, cifra/decifra, adulteração
rejeitada). Limitações: identidade estática por sessão (sem persistência),
áudio PTT/chamada ainda sem E2E, sem TOFU/rotação.
