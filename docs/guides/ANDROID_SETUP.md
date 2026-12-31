# Setup Android

## Pré-requisitos

- Android Studio recente.
- JDK 17.
- Android SDK Platform 35 e Build Tools correspondentes.
- Dois aparelhos físicos Android com Bluetooth Classic.

## Abrir e compilar

1. Abra a pasta `apps/android` no Android Studio.
2. Aguarde Gradle Sync.
3. Conecte aparelho físico com depuração USB habilitada.
4. Execute configuração `app`.

Pela linha de comando, com Gradle 8.10.2 instalado:

```bash
gradle -p apps/android :app:assembleDebug
```

## Testar dois aparelhos

1. Ative Bluetooth nos dois aparelhos.
2. Faça o pareamento nas configurações do Android.
3. Instale o mesmo APK nos dois.
4. No receptor, abra o app e toque em **Aguardar conexão**.
5. No emissor, toque em **Atualizar pareados** e selecione o receptor.
6. Envie uma mensagem curta.

## Observações

- O app não faz scan nem descoberta BLE. Só lista aparelhos que já estão pareados.
- O listener aceita uma conexão por vez.
- Mantenha o app aberto durante o teste; não há foreground service.
- Permissão `BLUETOOTH_CONNECT` é solicitada em Android 12+.
- O app não grava histórico em banco Android nesta versão.
- Para diagnóstico, registre modelo do aparelho, versão Android, resultado de conexão e logs sem incluir conteúdo privado.
