# Noise XX — estado atual

O crate `lupnex-crypto` usa o padrão `Noise_XX_25519_ChaChaPoly_SHA256` via `snow` e executa os três voos sobre um stream `Read + Write`, com prefixo u16 big-endian para delimitar cada mensagem de handshake.

Após o handshake, `NoiseSession::encrypt` e `decrypt` usam a cifra autenticada fornecida pelo Noise. `sas_code()` deriva seis dígitos do handshake hash para comparação visual.

**Limitações:** o crate não persiste chaves estáticas, não implementa trust-on-first-use, não confirma SAS em UI, não faz rotação de identidade e ainda não está ligado ao Android nem ao CLI. A API precisa de revisão de segurança e testes de interoperabilidade antes de uso real. Não trate o código SAS isoladamente como autenticação concluída: os dois usuários precisam compará-lo por um canal confiável.
