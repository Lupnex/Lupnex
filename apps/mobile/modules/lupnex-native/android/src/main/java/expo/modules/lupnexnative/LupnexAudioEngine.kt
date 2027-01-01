package expo.modules.lupnexnative

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.content.Context
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.SystemClock
import java.nio.ByteBuffer
import java.nio.ByteOrder
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.math.pow
import kotlin.math.sqrt
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Pipeline de voz nativo: captura 16 kHz mono PCM16 -> ADPCM -> frames AUDIO;
 * recepção ADPCM -> PCM16 -> AudioTrack. Bytes de áudio nunca cruzam para o JS.
 * PTT = captura sob demanda com burst máximo (backstop nativo do limite de
 * 30 s do floor control); chamada = captura+reprodução full-duplex com
 * AEC/NS/AGC da plataforma (source VOICE_COMMUNICATION) quando disponíveis.
 *
 * Encoder e decoder ADPCM resetam a cada burst: o encoder no startCapture e o
 * decoder no primeiro frame do burst (flag BURST_START) ou após silêncio
 * maior que o limiar — sem isso o estado do burst anterior vaza para o próximo.
 */
class LupnexAudioEngine(
    private val context: Context,
    private val sendAudioFrame: (payload: ByteArray, burstStart: Boolean, encrypted: Boolean) -> Unit,
    private val onError: (String) -> Unit,
    private val onCaptureStopped: () -> Unit = {},
    private val onLevel: (Float) -> Unit = {},
) {
    companion object {
        const val SAMPLE_RATE = 16000
        /** 20 ms por frame: 320 amostras -> 160 bytes ADPCM. */
        const val FRAME_SAMPLES = 320
        /** Burst máximo de PTT (espelho do MAX_PTT_BURST_MS do TS). */
        const val MAX_PTT_BURST_MS = 30_000L
        /** Silêncio acima disso = burst novo mesmo sem flag (peer antigo). */
        private const val DECODER_RESET_GAP_MS = 300L
    }

    private val executor = Executors.newCachedThreadPool()
    private val playbackQueue = LinkedBlockingQueue<ShortArray>(12) // ~240 ms de jitter
    private val encoder = Adpcm()
    private val decoder = Adpcm()
    private val captureLock = Any()

    @Volatile private var capturing = false
    @Volatile private var playing = false
    @Volatile private var lastAudioFrameAtMs = 0L
    private var record: AudioRecord? = null
    private var track: AudioTrack? = null
    private var echoCanceler: AcousticEchoCanceler? = null
    private var noiseSuppressor: NoiseSuppressor? = null
    private var gainControl: AutomaticGainControl? = null
    @Volatile private var sendKey: ByteArray? = null
    @Volatile private var receiveKey: ByteArray? = null
    private var sendCounter = 0L
    private var lastPcm: ShortArray? = null
    private var plcCount = 0
    private var focusRequest: AudioFocusRequest? = null
    private var previousMode = AudioManager.MODE_NORMAL
    private var previousSpeaker = false

    val isCapturing: Boolean get() = capturing

    /** Chaves de voz derivadas do Noise (após SAS). Sem chave, sem áudio. */
    fun setAudioKeys(send: ByteArray, receive: ByteArray) {
        sendKey = send.copyOf()
        receiveKey = receive.copyOf()
        sendCounter = 0L
    }

    fun clearAudioKeys() {
        sendKey = null
        receiveKey = null
        sendCounter = 0L
    }

    private fun nonce(counter: Long): ByteArray {
        val nonce = ByteArray(12)
        ByteBuffer.wrap(nonce).order(ByteOrder.LITTLE_ENDIAN).putLong(4, counter)
        return nonce
    }

    /** Payload = contador u32 LE + ChaCha20-Poly1305(ADPCM). */
    private fun encryptAudio(plain: ByteArray): ByteArray? {
        val key = sendKey ?: return null
        if (Build.VERSION.SDK_INT < 28) return null
        val counter = sendCounter++
        val cipher = Cipher.getInstance("ChaCha20-Poly1305")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "ChaCha20"), IvParameterSpec(nonce(counter)))
        val head = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(counter.toInt()).array()
        return head + cipher.doFinal(plain)
    }

    private fun decryptAudio(payload: ByteArray): ByteArray? {
        val key = receiveKey ?: return null
        if (Build.VERSION.SDK_INT < 28 || payload.size <= 4) return null
        val counter = ByteBuffer.wrap(payload, 0, 4).order(ByteOrder.LITTLE_ENDIAN).int.toLong() and 0xffffffffL
        val cipher = Cipher.getInstance("ChaCha20-Poly1305")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "ChaCha20"), IvParameterSpec(nonce(counter)))
        return cipher.doFinal(payload, 4, payload.size - 4)
    }

    private fun emitLevel(pcm: ShortArray, count: Int) {
        if (count <= 0) return
        var sum = 0.0
        for (i in 0 until count) sum += (pcm[i] / 32768.0) * (pcm[i] / 32768.0)
        onLevel(sqrt(sum / count).toFloat().coerceIn(0f, 1f))
    }

    /** Audio focus + modo comunicação + alto-falante (roteamento básico). */
    private fun acquireAudioRouting() {
        runCatching {
            val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            previousMode = manager.mode
            @Suppress("DEPRECATION") previousSpeaker = manager.isSpeakerphoneOn
            if (Build.VERSION.SDK_INT >= 26) {
                val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build(),
                    )
                    .build()
                focusRequest = request
                manager.requestAudioFocus(request)
            }
            manager.mode = AudioManager.MODE_IN_COMMUNICATION
            @Suppress("DEPRECATION") manager.isSpeakerphoneOn = true
        }
    }

    private fun releaseAudioRouting() {
        runCatching {
            val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            if (Build.VERSION.SDK_INT >= 26) focusRequest?.let { manager.abandonAudioFocusRequest(it) }
            focusRequest = null
            manager.mode = previousMode
            @Suppress("DEPRECATION") manager.isSpeakerphoneOn = previousSpeaker
        }
    }

    /**
     * Inicia a captura. [maxBurstMs] > 0 impõe teto nativo (PTT); 0 = sem teto
     * (chamada full-duplex). Ao bater o teto, para e avisa via onError.
     */
    @SuppressLint("MissingPermission")
    fun startCapture(maxBurstMs: Long = 0L) {
        synchronized(captureLock) {
            if (capturing) return
            if (sendKey == null) {
                onError("Áudio bloqueado: confirme o SAS para liberar a voz cifrada")
                onCaptureStopped()
                return
            }
            acquireAudioRouting()
            val minBuffer = AudioRecord.getMinBufferSize(
                SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
            )
            val recorder = AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minBuffer, FRAME_SAMPLES * 4),
            )
            if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                recorder.release()
                onError("Microfone indisponível (permissão RECORD_AUDIO?)")
                onCaptureStopped()
                return
            }
            attachEffects(recorder.audioSessionId)
            record = recorder
            encoder.reset()
            capturing = true
            recorder.startRecording()
            val startedAtMs = SystemClock.elapsedRealtime()
            executor.execute {
                val buffer = ShortArray(FRAME_SAMPLES)
                var firstFrame = true
                var burstExpired = false
                while (capturing) {
                    if (maxBurstMs > 0 &&
                        SystemClock.elapsedRealtime() - startedAtMs >= maxBurstMs
                    ) {
                        burstExpired = true
                        break
                    }
                    var filled = 0
                    while (capturing && filled < FRAME_SAMPLES) {
                        val read = recorder.read(buffer, filled, FRAME_SAMPLES - filled)
                        if (read <= 0) break
                        filled += read
                    }
                    if (filled > 0 && capturing) {
                        val burstStart = firstFrame
                        firstFrame = false
                        emitLevel(buffer, filled)
                        runCatching {
                            val encrypted = encryptAudio(encoder.encode(buffer, filled))
                                ?: error("ChaCha20-Poly1305 indisponível (Android 9+)")
                            sendAudioFrame(encrypted, burstStart, true)
                        }.onFailure { onError("Falha ao enviar áudio: ${it.message}") }
                    }
                }
                if (burstExpired) {
                    onError("PTT encerrado: limite de ${maxBurstMs / 1000} s por burst")
                    stopCapture()
                }
            }
        }
    }

    fun stopCapture() {
        val wasCapturing: Boolean
        synchronized(captureLock) {
            wasCapturing = capturing
            capturing = false
            runCatching { record?.stop() }
            record?.release()
            record = null
            releaseEffects()
        }
        if (wasCapturing) {
            releaseAudioRouting()
            onLevel(0f)
            onCaptureStopped()
        }
    }

    /** Enfileira payload ADPCM recebido para reprodução (descarta se atrasar demais). */
    fun playAudioFrame(payload: ByteArray, burstStart: Boolean = false, encrypted: Boolean = false) {
        if (!encrypted) {
            onError("Áudio em claro recusado (downgrade bloqueado)")
            return
        }
        val plain = runCatching { decryptAudio(payload) }.getOrNull()
        if (plain == null) {
            onError("Áudio cifrado inválido ou sem chave (SAS confirmado?)")
            return
        }
        ensurePlayback()
        val nowMs = SystemClock.elapsedRealtime()
        val gapMs = nowMs - lastAudioFrameAtMs
        lastAudioFrameAtMs = nowMs
        if (burstStart || gapMs > DECODER_RESET_GAP_MS) {
            // Burst novo: decoder volta ao estado inicial, igual ao encoder.
            decoder.reset()
            playbackQueue.clear()
        }
        val pcm = decoder.decode(plain)
        lastPcm = pcm
        plcCount = 0
        emitLevel(pcm, pcm.size)
        if (!playbackQueue.offer(pcm)) {
            playbackQueue.poll() // deadline: descarta o mais velho, sem travar
            playbackQueue.offer(pcm)
        }
    }

    private fun ensurePlayback() {
        if (playing) return
        val minBuffer = AudioTrack.getMinBufferSize(
            SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT,
        )
        val audioTrack = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setSampleRate(SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .build(),
            )
            .setBufferSizeInBytes(maxOf(minBuffer, FRAME_SAMPLES * 4))
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        track = audioTrack
        decoder.reset()
        lastAudioFrameAtMs = 0L
        playing = true
        audioTrack.play()
        executor.execute {
            while (playing) {
                val pcm = playbackQueue.poll(20, TimeUnit.MILLISECONDS)
                if (pcm != null) {
                    audioTrack.write(pcm, 0, pcm.size)
                } else if (lastPcm != null && plcCount < 3 &&
                    SystemClock.elapsedRealtime() - lastAudioFrameAtMs < 300
                ) {
                    // PLC simples: repete o último frame atenuado (até 60 ms).
                    plcCount++
                    val factor = 0.7f.pow(plcCount)
                    val concealed = ShortArray(lastPcm!!.size) { (lastPcm!![it] * factor).toInt().toShort() }
                    audioTrack.write(concealed, 0, concealed.size)
                }
            }
        }
    }

    fun stopPlayback() {
        playing = false
        playbackQueue.clear()
        runCatching { track?.stop() }
        track?.release()
        track = null
        lastAudioFrameAtMs = 0L
    }

    private fun attachEffects(sessionId: Int) {
        if (AcousticEchoCanceler.isAvailable()) {
            echoCanceler = AcousticEchoCanceler.create(sessionId)?.apply { enabled = true }
        }
        if (NoiseSuppressor.isAvailable()) {
            noiseSuppressor = NoiseSuppressor.create(sessionId)?.apply { enabled = true }
        }
        if (AutomaticGainControl.isAvailable()) {
            gainControl = AutomaticGainControl.create(sessionId)?.apply { enabled = true }
        }
    }

    private fun releaseEffects() {
        echoCanceler?.release(); echoCanceler = null
        noiseSuppressor?.release(); noiseSuppressor = null
        gainControl?.release(); gainControl = null
    }

    fun close() {
        stopCapture()
        stopPlayback()
        executor.shutdownNow()
    }
}
