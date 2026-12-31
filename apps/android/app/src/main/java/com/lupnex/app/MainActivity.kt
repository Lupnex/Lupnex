package com.lupnex.app

import android.Manifest
import android.bluetooth.BluetoothDevice
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat

class MainActivity : ComponentActivity() {
    private lateinit var transport: BluetoothRfcommTransport

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        transport = BluetoothRfcommTransport(applicationContext)
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    LupnexScreen(transport = transport)
                }
            }
        }
    }

    override fun onDestroy() {
        transport.close()
        super.onDestroy()
    }
}

@Composable
private fun LupnexScreen(transport: BluetoothRfcommTransport) {
    val status by transport.status.collectAsState()
    val messages by transport.messages.collectAsState()
    var devices by remember { mutableStateOf(emptyList<BluetoothDevice>()) }
    var message by remember { mutableStateOf("") }
    var permissionGranted by remember { mutableStateOf(Build.VERSION.SDK_INT < Build.VERSION_CODES.S) }

    val context = androidx.compose.ui.platform.LocalContext.current
    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted -> permissionGranted = granted }

    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            permissionGranted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.BLUETOOTH_CONNECT,
            ) == PackageManager.PERMISSION_GRANTED
            if (!permissionGranted) permissionLauncher.launch(Manifest.permission.BLUETOOTH_CONNECT)
        }
    }

    Column(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("LUPNEX", style = MaterialTheme.typography.headlineMedium)
        Text("Protótipo Android · texto local por Bluetooth")
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(12.dp)) {
                Text(status, style = MaterialTheme.typography.bodyLarge)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { if (permissionGranted) transport.startServer() }, enabled = permissionGranted) {
                        Text("Aguardar conexão")
                    }
                    Button(onClick = { if (permissionGranted) devices = runCatching { transport.bondedDevices() }.getOrDefault(emptyList()) }, enabled = permissionGranted) {
                        Text("Atualizar pareados")
                    }
                }
            }
        }

        Text("Aparelhos pareados", style = MaterialTheme.typography.titleMedium)
        if (!permissionGranted) {
            Text("Permissão Bluetooth necessária. Conceda BLUETOOTH_CONNECT para continuar.")
        } else if (devices.isEmpty()) {
            Text("Nenhum aparelho listado. Pareie os celulares nas configurações do Android e atualize.")
        } else {
            LazyColumn(modifier = Modifier.height(150.dp)) {
                items(devices, key = { it.address }) { device ->
                    Button(
                        onClick = { transport.connect(device) },
                        modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                    ) {
                        Text("${device.name ?: "Aparelho sem nome"} · ${device.address}")
                    }
                }
            }
        }

        Text("Conversa", style = MaterialTheme.typography.titleMedium)
        LazyColumn(modifier = Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            items(messages) { item -> Text(item) }
        }
        OutlinedTextField(
            value = message,
            onValueChange = { message = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Mensagem") },
            maxLines = 3,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { transport.sendText(message); message = "" }) { Text("Enviar") }
            Button(onClick = { transport.disconnect() }) { Text("Desconectar") }
        }
        Text(
            "Aviso: protótipo experimental. Ainda não há criptografia ponta a ponta no app Android, PTT ou garantia para emergências.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}
