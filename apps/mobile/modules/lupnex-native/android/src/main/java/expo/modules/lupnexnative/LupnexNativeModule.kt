package expo.modules.lupnexnative

import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Ponte Expo: transporte RFCOMM (Android↔Android) + BLE/L2CAP, áudio nativo
 * PTT/chamada e frames crus para o JS (controle/Noise/mesh). Bytes de áudio
 * nunca cruzam para o JS: frame AUDIO recebido vai direto ao motor de áudio.
 */
class LupnexNativeModule : Module() {
    private var rfcomm: LupnexRfcommTransport? = null
    private var ble: LupnexBleTransport? = null
    private var audio: LupnexAudioEngine? = null
    @Volatile private var useBle = false
    @Volatile private var peerConnected = false

    /**
     * Status do transporte ativo. Conectado sobe o foreground service; qualquer
     * queda (peer caiu, erro, disconnect manual) para captura/reprodução e o
     * serviço — não só o disconnect manual. Status do transporte inativo é
     * ignorado para não derrubar a UI/serviço da conexão vigente.
     */
    private fun emitStatus(sourceBle: Boolean, status: String, connected: Boolean, peerName: String?) {
        if (sourceBle != useBle) return
        peerConnected = connected
        val context = appContext.reactContext?.applicationContext
        if (connected) {
            if (context != null) {
                runCatching {
                    LupnexForegroundService.start(context, microphone = audio?.isCapturing == true)
                }
            }
        } else {
            audio?.stopCapture()
            audio?.stopPlayback()
            audio?.clearAudioKeys()
            if (context != null) runCatching { LupnexForegroundService.stop(context) }
        }
        sendEvent(
            "onStatus",
            mapOf("status" to status, "connected" to connected, "peerName" to peerName),
        )
    }

    /** Sobe o serviço com tipo microphone ANTES de abrir o microfone. */
    private fun startMicrophoneService() {
        val context = appContext.reactContext?.applicationContext ?: return
        runCatching { LupnexForegroundService.start(context, microphone = true) }
    }

    /** Captura parou: rebaixa para connectedDevice ou para o serviço se sem peer. */
    private fun onCaptureStopped() {
        val context = appContext.reactContext?.applicationContext ?: return
        runCatching {
            if (peerConnected) {
                LupnexForegroundService.start(context, microphone = false)
            } else {
                LupnexForegroundService.stop(context)
            }
        }
    }

    private fun emitError(message: String) = sendEvent("onError", mapOf("message" to message))

    private fun handleFrame(frame: LnxFrame) {
        if (frame.type == LnxFrameCodec.TYPE_AUDIO) {
            requireAudio().playAudioFrame(
                frame.payload,
                burstStart = frame.flags and LnxFrameCodec.FLAG_BURST_START != 0,
                encrypted = frame.flags and LnxFrameCodec.FLAG_ENCRYPTED != 0,
            )
            return
        }
        sendEvent(
            "onFrame",
            mapOf(
                "type" to frame.type,
                "flags" to frame.flags,
                "ttl" to frame.ttl,
                "streamId" to frame.streamId,
                "sequence" to frame.sequence,
                "payloadBase64" to Base64.encodeToString(frame.payload, Base64.NO_WRAP),
            ),
        )
    }

    private fun requireRfcomm(): LupnexRfcommTransport {
        rfcomm?.let { return it }
        val context = appContext.reactContext ?: error("Contexto Android indisponível")
        val created = LupnexRfcommTransport(
            context = context.applicationContext,
            onStatus = { status, connected, peerName -> emitStatus(false, status, connected, peerName) },
            onMessage = { body, sequence ->
                sendEvent("onMessage", mapOf("body" to body, "sequence" to sequence))
            },
            onError = { message -> emitError(message) },
            onFrame = { frame -> handleFrame(frame) },
        )
        rfcomm = created
        return created
    }

    private fun requireBle(): LupnexBleTransport {
        ble?.let { return it }
        val context = appContext.reactContext ?: error("Contexto Android indisponível")
        val created = LupnexBleTransport(
            context = context.applicationContext,
            onStatus = { status, connected, peerName -> emitStatus(true, status, connected, peerName) },
            onFrame = { frame -> handleFrame(frame) },
            onError = { message -> emitError(message) },
            onDiscovered = { name, address, rssi ->
                sendEvent("onDiscovered", mapOf("name" to name, "address" to address, "rssi" to rssi))
            },
        )
        ble = created
        return created
    }

    private fun requireAudio(): LupnexAudioEngine {
        audio?.let { return it }
        val context = appContext.reactContext ?: error("Contexto Android indisponível")
        val created = LupnexAudioEngine(
            context = context.applicationContext,
            sendAudioFrame = { payload, burstStart, encrypted ->
                if (useBle) {
                    val flags = LnxFrameCodec.FLAG_PRIORITY or
                        (if (burstStart) LnxFrameCodec.FLAG_BURST_START else 0) or
                        (if (encrypted) LnxFrameCodec.FLAG_ENCRYPTED else 0)
                    val bytes = LnxFrameCodec.encode(
                        LnxFrameCodec.TYPE_AUDIO, flags = flags, ttl = 1, streamId = 2, 0, payload,
                    )
                    requireBle().sendRawFrame(bytes)
                } else {
                    requireRfcomm().sendAudioPayload(payload, burstStart, encrypted)
                }
            },
            onError = { message -> emitError(message) },
            onCaptureStopped = { onCaptureStopped() },
            onLevel = { level -> sendEvent("onAudioLevel", mapOf("level" to level.toDouble())) },
        )
        audio = created
        return created
    }

    private fun sendRaw(frameBytes: ByteArray) {
        if (useBle) requireBle().sendRawFrame(frameBytes) else requireRfcomm().sendRawFrame(frameBytes)
    }

    override fun definition() = ModuleDefinition {
        Name("LupnexNative")

        Events("onStatus", "onMessage", "onError", "onFrame", "onDiscovered", "onAudioLevel")

        Function("getBondedDevices") {
            requireRfcomm().bondedDevices().map { (name, address) ->
                mapOf("name" to name, "address" to address)
            }
        }

        Function("startServer") {
            useBle = false
            requireRfcomm().startServer()
        }

        Function("connect") { address: String ->
            useBle = false
            requireRfcomm().connect(address)
        }

        Function("startBleDiscovery") {
            useBle = true
            requireBle().startDiscovery()
        }

        Function("stopBleDiscovery") {
            ble?.stopDiscovery()
        }

        Function("startBleServer") {
            useBle = true
            val context = appContext.reactContext ?: error("Contexto Android indisponível")
            requireBle().startServer(context.applicationContext)
        }

        Function("connectBle") { address: String ->
            useBle = true
            val context = appContext.reactContext ?: error("Contexto Android indisponível")
            requireBle().connect(context.applicationContext, address)
        }

        Function("connectL2cap") { address: String, psm: Int ->
            useBle = true
            requireBle().connectL2cap(address, psm)
        }

        Function("sendText") { text: String ->
            requireRfcomm().sendText(text)
        }

        Function("sendFrame") { frameBase64: String ->
            sendRaw(Base64.decode(frameBase64, Base64.NO_WRAP))
        }

        Function("startPtt") {
            startMicrophoneService()
            requireAudio().startCapture(maxBurstMs = LupnexAudioEngine.MAX_PTT_BURST_MS)
        }
        Function("stopPtt") { audio?.stopCapture() }
        Function("startCallAudio") {
            startMicrophoneService()
            requireAudio().startCapture()
        }
        Function("stopCallAudio") {
            audio?.stopCapture()
            audio?.stopPlayback()
        }

        Function("setAudioKeys") { sendKeyBase64: String, receiveKeyBase64: String ->
            requireAudio().setAudioKeys(
                Base64.decode(sendKeyBase64, Base64.NO_WRAP),
                Base64.decode(receiveKeyBase64, Base64.NO_WRAP),
            )
        }

        Function("clearAudioKeys") {
            audio?.clearAudioKeys()
        }

        Function("disconnect") {
            peerConnected = false
            rfcomm?.disconnect()
            ble?.disconnect()
            audio?.stopCapture()
            audio?.stopPlayback()
            appContext.reactContext?.let { LupnexForegroundService.stop(it.applicationContext) }
        }

        Function("getStatus") {
            if (useBle) ble?.status ?: "Desconectado" else rfcomm?.status ?: "Desconectado"
        }

        OnDestroy {
            peerConnected = false
            rfcomm?.close(); rfcomm = null
            ble?.close(); ble = null
            audio?.close(); audio = null
            appContext.reactContext?.let {
                runCatching { LupnexForegroundService.stop(it.applicationContext) }
            }
        }
    }
}
