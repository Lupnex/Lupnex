package expo.modules.lupnexnative

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Foreground service: mantém o processo vivo com a conexão Bluetooth ativa em
 * background. Ao capturar áudio (PTT/chamada) sobe também com o tipo
 * microphone — sem isso o Android 14+ mata a captura em background. Ao parar
 * a captura, o módulo rebaixa de volta para só connectedDevice; quando o peer
 * cai, o módulo para o serviço (não só no disconnect manual).
 */
class LupnexForegroundService : Service() {
    companion object {
        private const val CHANNEL_ID = "lupnex-connection"
        private const val NOTIFICATION_ID = 1001
        private const val EXTRA_MICROPHONE = "microphone"

        fun start(context: Context, microphone: Boolean = false) {
            val intent = Intent(context, LupnexForegroundService::class.java)
                .putExtra(EXTRA_MICROPHONE, microphone)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, LupnexForegroundService::class.java))
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val microphone = intent?.getBooleanExtra(EXTRA_MICROPHONE, false) == true
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Conexão LUPNEX", NotificationManager.IMPORTANCE_LOW),
            )
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(this)
        }
        val notification = builder
            .setContentTitle(if (microphone) "LUPNEX — microfone ativo" else "LUPNEX conectado")
            .setContentText(
                if (microphone) {
                    "Capturando áudio para o walkie-talkie/chamada Bluetooth"
                } else {
                    "Comunicação Bluetooth ativa em segundo plano"
                },
            )
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .build()
        when {
            // Tipo microphone existe a partir do Android 11 (API 30).
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> {
                var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
                if (microphone) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                startForeground(NOTIFICATION_ID, notification, type)
            }
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> {
                startForeground(
                    NOTIFICATION_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
                )
            }
            else -> startForeground(NOTIFICATION_ID, notification)
        }
        // Sem conexão não há o que manter vivo: não ressuscitar após morte do processo.
        return START_NOT_STICKY
    }
}
