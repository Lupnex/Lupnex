package com.lupnex.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class LnxFrameCodecTest {
    @Test fun textFrameRoundTripsUtf8() {
        val encoded = LnxFrameCodec.encodeText(42, "Olá 👋")
        val decoded = LnxFrameCodec.decode(encoded)
        assertEquals(42, decoded.sequence)
        assertEquals("Olá 👋", decoded.payload.toString(Charsets.UTF_8))
    }

    @Test fun rejectsTruncatedFrame() {
        assertThrows(IllegalArgumentException::class.java) {
            LnxFrameCodec.decode(byteArrayOf(0x11, 0x00))
        }
    }
}
