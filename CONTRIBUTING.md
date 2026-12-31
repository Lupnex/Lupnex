# Contribuindo

## Fluxo

1. Abra uma issue com objetivo, critérios observáveis, dependências e tamanho (P/M/G).
2. Crie branch a partir de `main`: `feat/nome-curto`, `fix/nome-curto` ou `docs/nome-curto`.
3. Faça commits em inglês usando Conventional Commits.
4. Abra PR pequeno e descreva como validar.
5. Não faça merge sem CI verde e revisão.

## Commits

Exemplos:

- `feat(protocol): validate LNX1 frame length`
- `fix(android): close RFCOMM socket on disconnect`
- `test(domain): cover invalid session transitions`
- `docs(security): clarify Android prototype threat model`

## Qualidade

Antes do PR:

```bash
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

Para Android, execute `:app:assembleDebug` e valide em aparelho físico quando tocar em Bluetooth. Não declare teste de hardware executado se ele não foi feito.

## Segurança

Não envie chaves, credenciais, dados pessoais ou logs com conteúdo privado. Vulnerabilidades devem ser reportadas de forma privada ao mantenedor, não em issue pública.
