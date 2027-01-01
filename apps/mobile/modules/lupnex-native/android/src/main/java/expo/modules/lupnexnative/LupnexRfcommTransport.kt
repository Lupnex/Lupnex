package expo.modules.lupnexnative

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.content.Context
import java.io.EOFException
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Porte do BluetoothRfcommTransport do scaffold apps/android para o módulo Expo,
 * sem coroutines (threads dedicadas) e com callbacks em vez de StateFlow.
 * O original permanece intacto como referência. RFCOMM seguro após pareamento manual.
 *
 * Envio serial: todo frame sai por um executor de uma thread só, na ordem em
 * que foi enfileirado — frames nunca se ultrapassam (Noise/áudio dependem disso).
 * Servidor cancelável: a referência ao server socket fica guardada e o
 * disconnect() o fecha, destravando o accept() bloqueante.
 */
class LupnexRfcommTransport(
    context: Context,
    private val onStatus: (status: String, connected: Boolean, peerName: String?) -> Unit,
    private val onMessage: (body: String, sequence: Int) -> Unit,
    private val onError: (message: String) -> Unit,
    private val onFrame: (frame: LnxFrame) -> Unit = {},
) {
    companion object {
        private val SERVICE_UUID: UUID = UUID.fromString("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
        private const val SERVICE_NAME = "LUPNEX-LNX1"
    }

    private val adapter: BluetoothAdapter? =
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    /** Threads de controle/leitura (accept, connect, read loop). */
    private val executor = Executors.newCachedThreadPool()
    /** Fila serial de envio: uma thread, ordem de enfileiramento preservada. */
    private val sendExecutor = Executors.newSingleThreadExecutor()
    private val sequence = AtomicInteger(0)

    @Volatile private var socket: BluetoothSocket? = null
    @Volatile private var serverSocket: BluetoothServerSocket? = null
    @Volatile var status: String = "Desconectado"
        private set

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

    @SuppressLint("MissingPermission")
    fun bondedDevices(): List<Pair<String, String>> {
        val current = adapter ?: return emptyList()
        if (!current.isEnabled) return emptyList()
        return runCatching {
            current.bondedDevices
                .map { (it.name ?: it.address) to it.address }
                .sortedBy { it.first }
        }.getOrDefault(emptyList())
    }

    @SuppressLint("MissingPermission")
    fun startServer() {
        val current = requireAdapter("aguardar conexão") ?: return
        closeServerSocket()
        executor.execute {
            var server: BluetoothServerSocket? = null
            try {
                emitStatus("Aguardando conexão Bluetooth…", connected = false)
                server = current.listenUsingRfcommWithServiceRecord(SERVICE_NAME, SERVICE_UUID)
                serverSocket = server
                val accepted = server.accept()
                attach(accepted)
            } catch (error: Exception) {
                // Fechamento intencional (disconnect/connect) não é erro para o usuário.
                if (serverSocket === server) {
                    onError("Falha ao aguardar: ${error.message ?: error.javaClass.simpleName}")
                    emitStatus("Desconectado", connected = false)
                }
            } finally {
                runCatching { server?.close() }
                if (serverSocket === server) serverSocket = null
            }
        }
    }

    @SuppressLint("MissingPermission")
    fun connect(address: String) {
        val current = requireAdapter("conectar") ?: return
        closeServerSocket()
        executor.execute {
            closeSocket()
            var candidate: BluetoothSocket? = null
            try {
                val device: BluetoothDevice = current.getRemoteDevice(address)
                emitStatus("Conectando a ${device.name ?: device.address}…", connected = false)
                current.cancelDiscovery()
                candidate = device.createRfcommSocketToServiceRecord(SERVICE_UUID)
                candidate.connect()
                attach(candidate)
            } catch (error: Exception) {
                runCatching { candidate?.close() }
                onError("Falha na conexão: ${error.message ?: error.javaClass.simpleName}")
                emitStatus("Desconectado", connected = false)
            }
        }
    }

    /** Enfileira a escrita na fila serial; a ordem de chamada é a ordem no fio. */
    private fun enqueueSend(buildBytes: () -> ByteArray) {
        sendExecutor.execute {
            try {
                val current = socket ?: error("Nenhum aparelho conectado")
                val bytes = buildBytes()
                current.outputStream.write(bytes)
                current.outputStream.flush()
            } catch (error: Exception) {
                onError("Falha ao enviar: ${error.message ?: error.javaClass.simpleName}")
            }
        }
    }

    fun sendText(text: String) {
        val normalized = text.trim()
        if (normalized.isEmpty()) return
        enqueueSend {
            LnxFrameCodec.encodeText(sequence.getAndIncrement() and 0xffff, normalized)
        }
    }

    /** Envia um frame LNX1 já montado (controle/relay/Noise vindos do JS). */
    fun sendRawFrame(frameBytes: ByteArray) {
        enqueueSend { frameBytes }
    }

    /** Envia payload de áudio ADPCM como frame AUDIO (stream 2, prioridade). */
    fun sendAudioPayload(payload: ByteArray, burstStart: Boolean = false, encrypted: Boolean = false) {
        enqueueSend {
            val flags = LnxFrameCodec.FLAG_PRIORITY or
                (if (burstStart) LnxFrameCodec.FLAG_BURST_START else 0) or
                (if (encrypted) LnxFrameCodec.FLAG_ENCRYPTED else 0)
            LnxFrameCodec.encode(
                LnxFrameCodec.TYPE_AUDIO, flags = flags, ttl = 1, streamId = 2,
                sequence.getAndIncrement() and 0xffff, payload,
            )
        }
    }

    val isConnected: Boolean get() = socket?.isConnected == true

    fun disconnect() {
        // Síncrono de propósito: fechar o server socket destrava o accept()
        // bloqueante e fechar o socket destrava a leitura, sem depender de fila.
        closeServerSocket()
        closeSocket()
        emitStatus("Desconectado", connected = false)
    }

    @SuppressLint("MissingPermission")
    private fun attach(newSocket: BluetoothSocket) {
        closeSocket()
        socket = newSocket
        val peer = newSocket.remoteDevice.name ?: newSocket.remoteDevice.address
        emitStatus("Conectado: $peer", connected = true, peerName = peer)
        executor.execute {
            try {
                val input = newSocket.inputStream
                while (true) {
                    val frameBytes = readFrame(input) ?: break
                    val frame = LnxFrameCodec.decode(frameBytes)
                    // Sem atalho de texto puro: tudo passa pela sessão Noise no JS.
                    onFrame(frame)
                }
                if (socket === newSocket) emitStatus("Conexão encerrada", connected = false)
            } catch (error: Exception) {
                if (socket === newSocket) {
                    onError("Conexão perdida: ${error.message ?: error.javaClass.simpleName}")
                    emitStatus("Desconectado", connected = false)
                }
            } finally {
                runCatching { newSocket.close() }
                if (socket === newSocket) socket = null
            }
        }
    }

    /** Retorna null apenas quando o stream termina antes do primeiro byte de um novo frame. */
    private fun readFrame(input: InputStream): ByteArray? {
        val header = ByteArray(LnxFrameCodec.HEADER_SIZE)
        val first = input.read()
        if (first < 0) return null
        header[0] = first.toByte()
        readFully(input, header, 1, LnxFrameCodec.HEADER_SIZE - 1)
        val length = (header[6].toInt() and 0xff) or ((header[7].toInt() and 0xff) shl 8)
        require(length <= LnxFrameCodec.MAX_PAYLOAD) { "Frame recebido excede o limite local" }
        val result = ByteArray(LnxFrameCodec.HEADER_SIZE + length)
        header.copyInto(result, 0)
        readFully(input, result, LnxFrameCodec.HEADER_SIZE, length)
        return result
    }

    private fun readFully(input: InputStream, buffer: ByteArray, offset: Int, length: Int) {
        var position = offset
        val end = offset + length
        while (position < end) {
            val count = input.read(buffer, position, end - position)
            if (count < 0) throw EOFException("Conexão terminou no meio de um frame")
            position += count
        }
    }

    private fun closeSocket() {
        val current = socket
        socket = null
        runCatching { current?.close() }
    }

    private fun closeServerSocket() {
        val current = serverSocket
        serverSocket = null
        runCatching { current?.close() }
    }

    fun close() {
        closeServerSocket()
        closeSocket()
        sendExecutor.shutdownNow()
        executor.shutdownNow()
    }
}
