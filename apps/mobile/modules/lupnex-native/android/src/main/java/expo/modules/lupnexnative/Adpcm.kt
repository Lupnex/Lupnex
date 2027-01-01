package expo.modules.lupnexnative

/**
 * IMA ADPCM (4 bits/amostra), espelho exato de src/protocol/adpcm.ts.
 * Codec de voz do PTT/chamada enquanto o Opus nativo não entra: 16 kHz mono
 * PCM16 -> 8 kB/s, sem dependência nova.
 */
class Adpcm {
    private var predicted = 0
    private var index = 0

    fun reset() {
        predicted = 0
        index = 0
    }

    private fun decodeNibble(nibble: Int): Short {
        val step = STEP_TABLE[index]
        var diff = step shr 3
        if (nibble and 4 != 0) diff += step
        if (nibble and 2 != 0) diff += step shr 1
        if (nibble and 1 != 0) diff += step shr 2
        predicted = (predicted + if (nibble and 8 != 0) -diff else diff).coerceIn(-32768, 32767)
        index = (index + INDEX_TABLE[nibble]).coerceIn(0, 88)
        return predicted.toShort()
    }

    private fun encodeSample(sample: Short): Int {
        val step = STEP_TABLE[index]
        var delta = sample.toInt() - predicted
        var nibble = 0
        if (delta < 0) {
            nibble = 8
            delta = -delta
        }
        if (delta >= step) {
            nibble = nibble or 4
            delta -= step
        }
        if (delta >= step shr 1) {
            nibble = nibble or 2
            delta -= step shr 1
        }
        if (delta >= step shr 2) nibble = nibble or 1
        decodeNibble(nibble)
        return nibble
    }

    /** PCM16 -> ADPCM empacotado (nibble baixo = primeira amostra). */
    fun encode(pcm: ShortArray, count: Int = pcm.size): ByteArray {
        val out = ByteArray((count + 1) / 2)
        for (i in 0 until count) {
            val nibble = encodeSample(pcm[i])
            if (i % 2 == 0) out[i shr 1] = nibble.toByte()
            else out[i shr 1] = (out[i shr 1].toInt() or (nibble shl 4)).toByte()
        }
        return out
    }

    /** ADPCM empacotado -> PCM16 (2 amostras por byte). */
    fun decode(data: ByteArray): ShortArray {
        val out = ShortArray(data.size * 2)
        for (i in data.indices) {
            out[i * 2] = decodeNibble(data[i].toInt() and 0x0f)
            out[i * 2 + 1] = decodeNibble((data[i].toInt() shr 4) and 0x0f)
        }
        return out
    }

    companion object {
        private val STEP_TABLE = intArrayOf(
            7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
            50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230,
            253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
            1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327,
            3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442,
            11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
            32767,
        )
        private val INDEX_TABLE = intArrayOf(-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8)
    }
}
