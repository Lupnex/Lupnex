package com.lupnex.app

import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Kotlin mirror do framing LNX1 para o protótipo Android. Deve ter testes de paridade com Rust. */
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
    private const val HEADER_SIZE = 8
    private const val TYPE_TEXT = 1
    private const val MAX_PAYLOAD = 16 * 1024

    fun encodeText(sequence: Int, text: String): ByteArray {
        val payload = text.toByteArray(Charsets.UTF_8)
        require(payload.size <= MAX_PAYLOAD) { "Mensagem excede o limite de $MAX_PAYLOAD bytes" }
        val output = ByteBuffer.allocate(HEADER_SIZE + payload.size).order(ByteOrder.LITTLE_ENDIAN)
        output.put(((VERSION shl 4) or TYPE_TEXT).toByte())
        output.put(0.toByte())
        output.put(1.toByte())
        output.put(1.toByte())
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
        require(type == TYPE_TEXT) { "Tipo de frame não suportado pelo chat: $type" }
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
