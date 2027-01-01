package expo.modules.lupnexnative

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.ParcelUuid
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * BLE: descoberta (scan + advertising com service UUID LUPNEX), transporte por
 * GATT (write/notify com fragmentação por MTU) e, no Android 10+, canal
 * L2CAP CoC quando o peer anuncia PSM. Frames LNX1 viajam inteiros por cima.
 * Sem aparelho físico para provar: código revisado, não testado em campo.
 *
 * "Conectado" só depois do CCCD: o servidor só emite conectado quando o cliente
 * assina as notificações (onDescriptorWriteRequest) e o cliente só emite
 * conectado quando a escrita do CCCD é confirmada (onDescriptorWrite). Antes
 * disso o outro lado descartaria notify/write em silêncio.
 *
 * Envio serial com controle de fluxo: uma fila de uma thread só; cada chunk
 * GATT espera a confirmação (onCharacteristicWrite/onNotificationSent) e o
 * retorno da chamada é conferido — chunk recusado vira erro visível, nunca
 * descarte silencioso. O preço é throughput menor que write-no-response,
 * aceitável para texto/controle e áudio ADPCM de 160 bytes por frame.
 */
@SuppressLint("MissingPermission")
class LupnexBleTransport(
    context: Context,
    private val onStatus: (status: String, connected: Boolean, peerName: String?) -> Unit,
    private val onFrame: (frame: LnxFrame) -> Unit,
    private val onError: (message: String) -> Unit,
    private val onDiscovered: (name: String, address: String, rssi: Int) -> Unit,
) {
    companion object {
        val SERVICE_UUID: UUID = UUID.fromString("6ba7b811-9dad-11d1-80b4-00c04fd430c8")
        val RX_UUID: UUID = UUID.fromString("6ba7b812-9dad-11d1-80b4-00c04fd430c8")
        val TX_UUID: UUID = UUID.fromString("6ba7b813-9dad-11d1-80b4-00c04fd430c8")
        private val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        /** Espera máxima pela confirmação de um chunk GATT antes de declarar falha. */
        private const val GATT_CONFIRM_TIMEOUT_MS = 2_000L
        /** Tentativas de iniciar write/notify quando a pilha recusa de imediato. */
        private const val GATT_START_ATTEMPTS = 20
        private const val GATT_START_RETRY_MS = 15L
    }

    private val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? = manager?.adapter
    /** Threads de controle/leitura (accept L2CAP, connect L2CAP, read loop). */
    private val executor = Executors.newCachedThreadPool()
    /** Fila serial de envio: frames e chunks nunca fora de ordem. */
    private val sendExecutor = Executors.newSingleThreadExecutor()
    private val reassembler = FrameReassembler(onFrame, onError)

    @Volatile private var gatt: BluetoothGatt? = null
    /** Cliente: true só após CCCD confirmado pelo servidor. */
    @Volatile private var gattReady = false
    @Volatile private var gattServer: BluetoothGattServer? = null
    /** Servidor: aparelhos que já assinaram o CCCD (só eles recebem notify). */
    private val subscribedDevices = ConcurrentHashMap<String, BluetoothDevice>()
    @Volatile private var l2capSocket: BluetoothSocket? = null
    @Volatile private var l2capServerSocket: BluetoothServerSocket? = null
    @Volatile private var mtu = 23
    @Volatile var status: String = "Desconectado"
        private set

    // Confirmação do chunk GATT em voo (a fila serial garante um por vez).
    @Volatile private var pendingWriteLatch: CountDownLatch? = null
    @Volatile private var pendingWriteStatus = BluetoothGatt.GATT_FAILURE
    @Volatile private var pendingNotifyLatch: CountDownLatch? = null
    @Volatile private var pendingNotifyStatus = BluetoothGatt.GATT_FAILURE

    private fun emitStatus(text: String, connected: Boolean, peerName: String? = null) {
        status = text
        onStatus(text, connected, peerName)
    }

    /** Adapter utilizável ou null já reportando o motivo (ausente/desligado). */
    private fun requireAdapter(action: String): BluetoothAdapter? {
        val current = adapter
        if (current == null) {
            onError("Bluetooth indisponível neste aparelho; não foi possível $action")
            emitStatus("Desconectado", connected = false)
            return null
        }
        if (!current.isEnabled) {
            onError("Bluetooth desligado; ligue o Bluetooth para $action")
            emitStatus("Desconectado", connected = false)
            return null
        }
        return current
    }

    // ---------- descoberta ----------
    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val device = result.device
            onDiscovered(device.name ?: device.address, device.address, result.rssi)
        }

        override fun onScanFailed(errorCode: Int) {
            onError("Scan BLE falhou (código $errorCode)")
        }
    }

    fun startDiscovery() {
        val current = requireAdapter("procurar aparelhos BLE") ?: return
        val scanner = current.bluetoothLeScanner ?: run { onError("BLE indisponível"); return }
        val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE_UUID)).build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        scanner.startScan(listOf(filter), settings, scanCallback)
        startAdvertising()
        emitStatus("Procurando aparelhos LUPNEX (BLE)…", connected = false)
    }

    fun stopDiscovery() {
        runCatching { adapter?.bluetoothLeScanner?.stopScan(scanCallback) }
        runCatching { adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback) }
    }

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartFailure(errorCode: Int) {
            onError("Advertising BLE falhou (código $errorCode); aparelho pode não suportar peripheral")
        }
    }

    private fun startAdvertising() {
        val current = adapter ?: return
        if (!current.isEnabled) {
            onError("Bluetooth desligado; advertising BLE não iniciou")
            return
        }
        val advertiser = current.bluetoothLeAdvertiser ?: return
        if (current.isMultipleAdvertisementSupported != true) {
            onError("Este aparelho não suporta advertising BLE (peripheral)")
            return
        }
        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setConnectable(true).build()
        val data = AdvertiseData.Builder()
            .addServiceUuid(ParcelUuid(SERVICE_UUID))
            .setIncludeDeviceName(false).build()
        advertiser.startAdvertising(settings, data, advertiseCallback)
    }

    // ---------- GATT server (quem aguarda) ----------
    fun startServer(context: Context) {
        val current = requireAdapter("aguardar conexão BLE") ?: return
        val bluetoothManager = manager ?: run {
            onError("Bluetooth indisponível neste aparelho; não foi possível aguardar conexão BLE")
            emitStatus("Desconectado", connected = false)
            return
        }
        startAdvertising()
        val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        val rx = BluetoothGattCharacteristic(
            RX_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE,
        )
        val tx = BluetoothGattCharacteristic(
            TX_UUID,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ,
        )
        tx.addDescriptor(
            BluetoothGattDescriptor(
                CCCD_UUID,
                BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE,
            ),
        )
        service.addCharacteristic(rx)
        service.addCharacteristic(tx)
        val server = bluetoothManager.openGattServer(context, serverCallback)
        if (server == null) {
            onError("Não foi possível abrir o servidor GATT BLE")
            emitStatus("Desconectado", connected = false)
            return
        }
        gattServer = server
        if (!server.addService(service)) {
            onError("Não foi possível publicar o serviço LUPNEX BLE")
        }
        // L2CAP CoC: anuncia PSM dinâmico via GATT quando suportado (API 29+).
        // Server socket guardado: disconnect() fecha e destrava o accept().
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            closeL2capServerSocket()
            executor.execute {
                var l2capServer: BluetoothServerSocket? = null
                try {
                    l2capServer = current.listenUsingInsecureL2capChannel()
                    l2capServerSocket = l2capServer
                    emitStatus("Aguardando BLE/L2CAP (PSM ${l2capServer.psm})…", connected = false)
                    val accepted = l2capServer.accept()
                    attachL2cap(accepted)
                } catch (error: Exception) {
                    // Fechamento intencional (disconnect) não é erro para o usuário.
                    if (l2capServerSocket === l2capServer) {
                        onError("L2CAP indisponível: ${error.message ?: error.javaClass.simpleName}")
                    }
                } finally {
                    runCatching { l2capServer?.close() }
                    if (l2capServerSocket === l2capServer) l2capServerSocket = null
                }
            }
        }
        emitStatus("Aguardando conexão BLE…", connected = false)
    }

    private val serverCallback = object : BluetoothGattServerCallback() {
        override fun onConnectionStateChange(device: BluetoothDevice, statusCode: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                // Ainda NÃO conectado para a aplicação: falta o cliente assinar o CCCD.
                emitStatus(
                    "BLE: ${device.name ?: device.address} conectou, aguardando assinatura…",
                    connected = false,
                )
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                subscribedDevices.remove(device.address)
                releasePendingGatt()
                if (subscribedDevices.isEmpty() && l2capSocket == null) {
                    emitStatus("Desconectado", connected = false)
                }
            }
        }

        override fun onDescriptorWriteRequest(
            device: BluetoothDevice, requestId: Int, descriptor: BluetoothGattDescriptor,
            preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?,
        ) {
            val isCccd = descriptor.uuid == CCCD_UUID
            val enable = value?.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) == true
            val disable = value?.contentEquals(BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE) == true
            if (responseNeeded) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
            }
            if (!isCccd) return
            if (enable) {
                subscribedDevices[device.address] = device
                val peer = device.name ?: device.address
                emitStatus("Conectado (BLE): $peer", connected = true, peerName = peer)
            } else if (disable) {
                subscribedDevices.remove(device.address)
                if (subscribedDevices.isEmpty() && l2capSocket == null) {
                    emitStatus("Desconectado", connected = false)
                }
            }
        }

        override fun onNotificationSent(device: BluetoothDevice, statusCode: Int) {
            pendingNotifyStatus = statusCode
            pendingNotifyLatch?.countDown()
        }

        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice, requestId: Int, characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray,
        ) {
            reassembler.feed(value)
            if (responseNeeded) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
            }
        }

        override fun onMtuChanged(device: BluetoothDevice, newMtu: Int) {
            mtu = newMtu
        }
    }

    // ---------- GATT client (quem conecta) ----------
    fun connect(context: Context, address: String) {
        val current = requireAdapter("conectar via BLE") ?: return
        stopDiscovery()
        val device = try {
            current.getRemoteDevice(address)
        } catch (error: IllegalArgumentException) {
            onError("Endereço Bluetooth inválido: $address")
            emitStatus("Desconectado", connected = false)
            return
        }
        gattReady = false
        emitStatus("Conectando BLE a ${device.name ?: address}…", connected = false)
        gatt = device.connectGatt(context, false, clientCallback, BluetoothDevice.TRANSPORT_LE)
        if (gatt == null) {
            onError("Não foi possível iniciar a conexão BLE")
            emitStatus("Desconectado", connected = false)
        }
    }

    private val clientCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, statusCode: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                if (statusCode != BluetoothGatt.GATT_SUCCESS) {
                    onError("Conexão BLE falhou (código $statusCode)")
                    emitStatus("Desconectado", connected = false)
                    return
                }
                gatt.requestMtu(517)
                gatt.discoverServices()
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                gattReady = false
                releasePendingGatt()
                emitStatus("Desconectado", connected = false)
            }
        }

        override fun onMtuChanged(gatt: BluetoothGatt, newMtu: Int, statusCode: Int) {
            if (statusCode == BluetoothGatt.GATT_SUCCESS) mtu = newMtu
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, statusCode: Int) {
            if (statusCode != BluetoothGatt.GATT_SUCCESS) {
                onError("Descoberta de serviços BLE falhou (código $statusCode)")
                emitStatus("Desconectado", connected = false)
                return
            }
            val service = gatt.getService(SERVICE_UUID)
            val tx = service?.getCharacteristic(TX_UUID)
            val descriptor = tx?.getDescriptor(CCCD_UUID)
            if (tx == null || descriptor == null) {
                onError("Peer sem serviço LUPNEX BLE")
                emitStatus("Desconectado", connected = false)
                return
            }
            if (!gatt.setCharacteristicNotification(tx, true)) {
                onError("Não foi possível ativar notificações BLE locais")
                emitStatus("Desconectado", connected = false)
                return
            }
            // "Conectado" só no onDescriptorWrite confirmado, não aqui.
            emitStatus("BLE: assinando notificações…", connected = false)
            val started = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                gatt.writeDescriptor(descriptor, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) == 0
            } else {
                @Suppress("DEPRECATION")
                descriptor.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                @Suppress("DEPRECATION")
                gatt.writeDescriptor(descriptor)
            }
            if (!started) {
                onError("Não foi possível assinar notificações BLE (CCCD recusado)")
                emitStatus("Desconectado", connected = false)
            }
        }

        override fun onDescriptorWrite(
            gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, statusCode: Int,
        ) {
            if (descriptor.uuid != CCCD_UUID) return
            if (statusCode == BluetoothGatt.GATT_SUCCESS) {
                gattReady = true
                val peer = gatt.device.name ?: gatt.device.address
                emitStatus("Conectado (BLE): $peer", connected = true, peerName = peer)
            } else {
                gattReady = false
                onError("Assinatura BLE (CCCD) falhou (código $statusCode)")
                emitStatus("Desconectado", connected = false)
            }
        }

        override fun onCharacteristicWrite(
            gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, statusCode: Int,
        ) {
            pendingWriteStatus = statusCode
            pendingWriteLatch?.countDown()
        }

        override fun onCharacteristicChanged(
            gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray,
        ) {
            reassembler.feed(value)
        }

        @Deprecated("API < 33")
        override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            @Suppress("DEPRECATION")
            reassembler.feed(characteristic.value ?: return)
        }
    }

    // ---------- L2CAP ----------
    fun connectL2cap(address: String, psm: Int) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            onError("L2CAP CoC exige Android 10+")
            return
        }
        val current = requireAdapter("conectar via L2CAP") ?: return
        executor.execute {
            var socket: BluetoothSocket? = null
            try {
                val device = current.getRemoteDevice(address)
                socket = device.createInsecureL2capChannel(psm)
                socket.connect()
                attachL2cap(socket)
            } catch (error: Exception) {
                runCatching { socket?.close() }
                onError("Falha L2CAP: ${error.message ?: error.javaClass.simpleName}")
                emitStatus("Desconectado", connected = false)
            }
        }
    }

    private fun attachL2cap(socket: BluetoothSocket) {
        l2capSocket = socket
        val peer = socket.remoteDevice.name ?: socket.remoteDevice.address
        emitStatus("Conectado (L2CAP): $peer", connected = true, peerName = peer)
        executor.execute {
            val input: InputStream = socket.inputStream
            val buffer = ByteArray(4096)
            try {
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    reassembler.feed(buffer.copyOf(count))
                }
            } catch (error: Exception) {
                if (l2capSocket === socket) {
                    onError("L2CAP encerrado: ${error.message ?: error.javaClass.simpleName}")
                }
            } finally {
                runCatching { socket.close() }
                if (l2capSocket === socket) {
                    l2capSocket = null
                    emitStatus("Desconectado", connected = false)
                }
            }
        }
    }

    // ---------- envio serial com controle de fluxo ----------
    fun sendRawFrame(frameBytes: ByteArray) {
        sendExecutor.execute {
            try {
                sendFrameSerial(frameBytes)
            } catch (error: Exception) {
                onError("Falha ao enviar (BLE): ${error.message ?: error.javaClass.simpleName}")
            }
        }
    }

    private fun sendFrameSerial(frameBytes: ByteArray) {
        l2capSocket?.let { socket ->
            socket.outputStream.write(frameBytes)
            socket.outputStream.flush()
            return
        }
        val client = gatt
        val server = gattServer
        val chunkSize = maxOf(20, mtu - 3)
        val chunks = frameBytes.toList().chunked(chunkSize).map { it.toByteArray() }
        when {
            client != null -> {
                if (!gattReady) error("BLE ainda não assinou notificações (CCCD pendente)")
                val rx = client.getService(SERVICE_UUID)?.getCharacteristic(RX_UUID)
                    ?: error("Característica RX ausente")
                for (chunk in chunks) writeChunkConfirmed(client, rx, chunk)
            }
            server != null -> {
                val tx = server.getService(SERVICE_UUID)?.getCharacteristic(TX_UUID)
                    ?: error("Característica TX ausente")
                val devices = subscribedDevices.values.toList()
                if (devices.isEmpty()) error("Sem peer BLE assinado (CCCD pendente)")
                for (chunk in chunks) {
                    for (device in devices) notifyChunkConfirmed(server, device, tx, chunk)
                }
            }
            else -> error("Nenhum transporte BLE ativo")
        }
    }

    /** Write com resposta: confere o retorno e espera o onCharacteristicWrite. */
    @Suppress("DEPRECATION") // APIs pré-33 de writeCharacteristic
    private fun writeChunkConfirmed(
        client: BluetoothGatt, rx: BluetoothGattCharacteristic, chunk: ByteArray,
    ) {
        val latch = CountDownLatch(1)
        pendingWriteStatus = BluetoothGatt.GATT_FAILURE
        pendingWriteLatch = latch
        try {
            var started = false
            for (attempt in 0 until GATT_START_ATTEMPTS) {
                started = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    client.writeCharacteristic(
                        rx, chunk, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT,
                    ) == 0
                } else {
                    rx.value = chunk
                    rx.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                    client.writeCharacteristic(rx)
                }
                if (started) break
                Thread.sleep(GATT_START_RETRY_MS)
            }
            if (!started) error("Pilha BLE recusou o write repetidamente; frame não enviado")
            if (!latch.await(GATT_CONFIRM_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
                error("Timeout aguardando confirmação de write BLE; frame pode ter se perdido")
            }
            if (pendingWriteStatus != BluetoothGatt.GATT_SUCCESS) {
                error("Write BLE falhou (código $pendingWriteStatus); frame não confirmado")
            }
        } finally {
            if (pendingWriteLatch === latch) pendingWriteLatch = null
        }
    }

    /** Notify: confere o retorno e espera o onNotificationSent. */
    @Suppress("DEPRECATION") // APIs pré-33 de notifyCharacteristicChanged
    private fun notifyChunkConfirmed(
        server: BluetoothGattServer, device: BluetoothDevice,
        tx: BluetoothGattCharacteristic, chunk: ByteArray,
    ) {
        val latch = CountDownLatch(1)
        pendingNotifyStatus = BluetoothGatt.GATT_FAILURE
        pendingNotifyLatch = latch
        try {
            var started = false
            for (attempt in 0 until GATT_START_ATTEMPTS) {
                started = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    server.notifyCharacteristicChanged(device, tx, false, chunk) == 0
                } else {
                    tx.value = chunk
                    server.notifyCharacteristicChanged(device, tx, false)
                }
                if (started) break
                Thread.sleep(GATT_START_RETRY_MS)
            }
            if (!started) error("Pilha BLE recusou o notify repetidamente; frame não enviado")
            if (!latch.await(GATT_CONFIRM_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
                error("Timeout aguardando confirmação de notify BLE; frame pode ter se perdido")
            }
            if (pendingNotifyStatus != BluetoothGatt.GATT_SUCCESS) {
                error("Notify BLE falhou (código $pendingNotifyStatus); frame não confirmado")
            }
        } finally {
            if (pendingNotifyLatch === latch) pendingNotifyLatch = null
        }
    }

    /** Destrava um envio esperando confirmação quando o enlace cai. */
    private fun releasePendingGatt() {
        pendingWriteStatus = BluetoothGatt.GATT_FAILURE
        pendingWriteLatch?.countDown()
        pendingNotifyStatus = BluetoothGatt.GATT_FAILURE
        pendingNotifyLatch?.countDown()
    }

    val isConnected: Boolean
        get() = gattReady || subscribedDevices.isNotEmpty() || l2capSocket != null

    fun disconnect() {
        stopDiscovery()
        releasePendingGatt()
        gattReady = false
        runCatching { gatt?.disconnect() }
        runCatching { gatt?.close() }
        gatt = null
        subscribedDevices.clear()
        runCatching { gattServer?.close() }
        gattServer = null
        closeL2capServerSocket()
        val socket = l2capSocket
        l2capSocket = null
        runCatching { socket?.close() }
        emitStatus("Desconectado", connected = false)
    }

    private fun closeL2capServerSocket() {
        val current = l2capServerSocket
        l2capServerSocket = null
        runCatching { current?.close() }
    }

    fun close() {
        disconnect()
        sendExecutor.shutdownNow()
        executor.shutdownNow()
    }
}

/** Remonta frames LNX1 a partir de chunks arbitrários (GATT/L2CAP). */
class FrameReassembler(
    private val onFrame: (LnxFrame) -> Unit,
    private val onError: (String) -> Unit,
) {
    private var buffer = ByteArray(0)

    @Synchronized
    fun feed(chunk: ByteArray) {
        buffer += chunk
        while (buffer.size >= LnxFrameCodec.HEADER_SIZE) {
            val length = (buffer[6].toInt() and 0xff) or ((buffer[7].toInt() and 0xff) shl 8)
            if (length > LnxFrameCodec.MAX_PAYLOAD) {
                onError("Frame BLE excede o limite local; buffer descartado")
                buffer = ByteArray(0)
                return
            }
            val total = LnxFrameCodec.HEADER_SIZE + length
            if (buffer.size < total) return
            val frameBytes = buffer.copyOf(total)
            buffer = buffer.copyOfRange(total, buffer.size)
            runCatching { onFrame(LnxFrameCodec.decode(frameBytes)) }
                .onFailure { onError("Frame BLE inválido: ${it.message}") }
        }
    }
}

private fun List<Byte>.toByteArray(): ByteArray {
    val out = ByteArray(size)
    forEachIndexed { index, byte -> out[index] = byte }
    return out
}
