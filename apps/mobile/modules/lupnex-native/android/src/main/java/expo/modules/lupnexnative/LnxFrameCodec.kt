package expo.modules.lupnexnative

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Porte do LnxFrameCodec do scaffold apps/android (mesmo contrato, sem alterar o original).
 * Espelho do framing LNX1: header de 8 bytes, limite local de payload de 16 KiB.
 */
data class LnxFrame(
    val type: Int,
    val flags: Int,
    val ttl: Int,
    val streamId: Int,
    val sequence: Int,
    val payload: ByteArray,
)

object LnxFrameCodec {
    private const val VERSION = 1
    const val HEADER_SIZE = 8
    const val TYPE_TEXT = 1
    const val TYPE_AUDIO = 2
    const val TYPE_CONTROL = 3
    const val TYPE_ACK = 4
    const val TYPE_RELAY = 5
    const val FLAG_ENCRYPTED = 1
    const val FLAG_PRIORITY = 1 shl 3
    /** Primeiro frame AUDIO de um burst de PTT/chamada: receptor reseta o decoder ADPCM. */
    const val FLAG_BURST_START = 1 shl 4
    private val KNOWN_TYPES = setOf(TYPE_TEXT, TYPE_AUDIO, TYPE_CONTROL, TYPE_ACK, TYPE_RELAY)
    const val MAX_PAYLOAD = 16 * 1024

    fun encodeText(sequence: Int, text: String): ByteArray =
        encode(TYPE_TEXT, flags = 0, ttl = 1, streamId = 1, sequence, text.toByteArray(Charsets.UTF_8))

    fun encode(type: Int, flags: Int, ttl: Int, streamId: Int, sequence: Int, payload: ByteArray): ByteArray {
        require(type in KNOWN_TYPES) { "Tipo de frame desconhecido: $type" }
        require(payload.size <= MAX_PAYLOAD) { "Payload excede o limite de $MAX_PAYLOAD bytes" }
        val output = ByteBuffer.allocate(HEADER_SIZE + payload.size).order(ByteOrder.LITTLE_ENDIAN)
        output.put(((VERSION shl 4) or type).toByte())
        output.put(flags.toByte())
        output.put(ttl.toByte())
        output.put(streamId.toByte())
        output.putShort(sequence.toShort())
        output.putShort(payload.size.toShort())
        output.put(payload)
        return output.array()
    }

    fun decode(bytes: ByteArray): LnxFrame {
        require(bytes.size >= HEADER_SIZE) { "Header LNX1 truncado" }
        val input = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val first = input.get().toInt() and 0xff
        val version = first ushr 4
        val type = first and 0x0f
        require(version == VERSION) { "Versão LNX1 não suportada: $version" }
        require(type in KNOWN_TYPES) { "Tipo de frame desconhecido: $type" }
        val flags = input.get().toInt() and 0xff
        val ttl = input.get().toInt() and 0xff
        val streamId = input.get().toInt() and 0xff
        val sequence = input.short.toInt() and 0xffff
        val payloadLength = input.short.toInt() and 0xffff
        require(payloadLength <= MAX_PAYLOAD) { "Payload excede limite" }
        require(bytes.size == HEADER_SIZE + payloadLength) { "Tamanho do frame inconsistente" }
        val payload = ByteArray(payloadLength)
        input.get(payload)
        return LnxFrame(type, flags, ttl, streamId, sequence, payload)
    }
}
