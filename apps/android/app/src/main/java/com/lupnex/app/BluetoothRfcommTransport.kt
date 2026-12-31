package com.lupnex.app

import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.DataInputStream
import java.io.EOFException
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Job

/** Transporte Android-only de protótipo: RFCOMM seguro do sistema, após pareamento manual. */
class BluetoothRfcommTransport(context: Context) {
    companion object {
        private val SERVICE_UUID: UUID = UUID.fromString("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
        private const val SERVICE_NAME = "LUPNEX-LNX1"
    }

    private val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val sequence = AtomicInteger(0)
    private val outputLock = Any()

    private val _status = MutableStateFlow("Desconectado")
    val status: StateFlow<String> = _status.asStateFlow()

    private val _messages = MutableStateFlow<List<String>>(emptyList())
    val messages: StateFlow<List<String>> = _messages.asStateFlow()

    @Volatile private var socket: android.bluetooth.BluetoothSocket? = null
    private var serverJob: Job? = null
    private var readerJob: Job? = null

    fun bondedDevices(): List<BluetoothDevice> = adapter.bondedDevices
        .sortedBy { it.name ?: it.address }

    fun startServer() {
        serverJob?.cancel()
        serverJob = scope.launch {
            try {
                _status.value = "Aguardando conexão Bluetooth…"
                val server = adapter.listenUsingRfcommWithServiceRecord(SERVICE_NAME, SERVICE_UUID)
                val accepted = withContext(Dispatchers.IO) { server.accept() }
                server.close()
                attach(accepted, "Conectado: ${accepted.remoteDevice.name ?: accepted.remoteDevice.address}")
            } catch (error: Exception) {
                _status.value = "Falha ao aguardar: ${error.message ?: error.javaClass.simpleName}"
            }
        }
    }

    fun connect(device: BluetoothDevice) {
        serverJob?.cancel()
        scope.launch {
            closeSocket()
            try {
                _status.value = "Conectando a ${device.name ?: device.address}…"
                val candidate = device.createRfcommSocketToServiceRecord(SERVICE_UUID)
                candidate.connect()
                attach(candidate, "Conectado: ${device.name ?: device.address}")
            } catch (error: Exception) {
                _status.value = "Falha na conexão: ${error.message ?: error.javaClass.simpleName}"
            }
        }
    }

    fun sendText(text: String) {
        val normalized = text.trim()
        if (normalized.isEmpty()) return
        scope.launch {
            try {
                val current = socket ?: error("Nenhum aparelho conectado")
                val bytes = LnxFrameCodec.encodeText(sequence.getAndIncrement() and 0xffff, normalized)
                synchronized(outputLock) {
                    current.outputStream.write(bytes)
                    current.outputStream.flush()
                }
                _messages.value = _messages.value + "Você: $normalized"
            } catch (error: Exception) {
                _status.value = "Falha ao enviar: ${error.message ?: error.javaClass.simpleName}"
            }
        }
    }

    fun disconnect() {
        scope.launch { closeSocket() }
    }

    private fun attach(newSocket: android.bluetooth.BluetoothSocket, statusText: String) {
        closeSocket()
        socket = newSocket
        _status.value = statusText
        readerJob?.cancel()
        readerJob = scope.launch {
            try {
                val input = newSocket.inputStream
                while (true) {
                    val frameBytes = readFrame(input) ?: break
                    val frame = LnxFrameCodec.decode(frameBytes)
                    val body = frame.payload.toString(Charsets.UTF_8)
                    _messages.value = _messages.value + "Par: $body"
                }
                _status.value = "Conexão encerrada"
            } catch (error: Exception) {
                _status.value = "Conexão perdida: ${error.message ?: error.javaClass.simpleName}"
            } finally {
                runCatching { newSocket.close() }
                if (socket === newSocket) socket = null
            }
        }
    }

    /** Retorna null apenas quando o stream termina antes do primeiro byte de um novo frame. */
    private fun readFrame(input: InputStream): ByteArray? {
        val header = ByteArray(8)
        val first = input.read()
        if (first < 0) return null
        header[0] = first.toByte()
        readFully(input, header, 1, 7)
        val length = (header[6].toInt() and 0xff) or ((header[7].toInt() and 0xff) shl 8)
        require(length <= 16 * 1024) { "Frame recebido excede o limite local" }
        val result = ByteArray(8 + length)
        header.copyInto(result, 0)
        readFully(input, result, 8, length)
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
        readerJob?.cancel()
        readerJob = null
        runCatching { socket?.close() }
        socket = null
        _status.value = "Desconectado"
    }

    fun close() {
        runCatching { socket?.close() }
        scope.cancel()
    }
}
