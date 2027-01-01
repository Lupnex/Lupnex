import AVFoundation
import Foundation

// Codec LNX1 + ADPCM + áudio iOS. Espelhos dos contratos TS/Kotlin.
// NÃO compilado neste ambiente (sem Mac/Xcode): revisar no primeiro build iOS.

struct LnxFrameIOS {
  let type: Int
  let flags: Int
  let ttl: Int
  let streamId: Int
  let sequence: Int
  let payload: Data
}

enum LnxFrameCodecIOS {
  static func encode(type: Int, flags: Int, ttl: Int, streamId: Int, sequence: Int, payload: Data) -> Data {
    var out = Data(capacity: 8 + payload.count)
    out.append(UInt8((1 << 4) | type))
    out.append(UInt8(flags))
    out.append(UInt8(ttl))
    out.append(UInt8(streamId))
    out.append(UInt8(sequence & 0xff))
    out.append(UInt8((sequence >> 8) & 0xff))
    out.append(UInt8(payload.count & 0xff))
    out.append(UInt8((payload.count >> 8) & 0xff))
    out.append(payload)
    return out
  }

  static func encodeText(sequence: Int, text: String) -> Data {
    encode(type: 1, flags: 0, ttl: 1, streamId: 1, sequence: sequence, payload: Data(text.utf8))
  }

  static func encodeAudio(payload: Data) -> Data {
    encode(type: 2, flags: 8 | 1, ttl: 1, streamId: 2, sequence: 0, payload: payload) // priority|encrypted
  }

  static func decode(_ bytes: Data) -> LnxFrameIOS? {
    guard bytes.count >= 8, bytes[0] >> 4 == 1 else { return nil }
    let length = Int(bytes[6]) | (Int(bytes[7]) << 8)
    guard bytes.count == 8 + length, length <= 16 * 1024 else { return nil }
    return LnxFrameIOS(
      type: Int(bytes[0] & 0x0f), flags: Int(bytes[1]), ttl: Int(bytes[2]),
      streamId: Int(bytes[3]),
      sequence: Int(bytes[4]) | (Int(bytes[5]) << 8),
      payload: bytes.subdata(in: 8..<bytes.count))
  }
}

struct FrameReassembler {
  private var buffer = Data()

  mutating func feed(_ chunk: Data, onFrame: (LnxFrameIOS) -> Void) {
    buffer.append(chunk)
    while buffer.count >= 8 {
      let length = Int(buffer[6]) | (Int(buffer[7]) << 8)
      if length > 16 * 1024 { buffer.removeAll(); return }
      let total = 8 + length
      if buffer.count < total { return }
      let frameBytes = buffer.subdata(in: 0..<total)
      buffer.removeSubrange(0..<total)
      if let frame = LnxFrameCodecIOS.decode(frameBytes) { onFrame(frame) }
    }
  }
}

/// IMA ADPCM, espelho de adpcm.ts/Adpcm.kt.
final class AdpcmIOS {
  private var predicted = 0
  private var index = 0
  private static let stepTable = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
    50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230,
    253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
    1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327,
    3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442,
    11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
  ]
  private static let indexTable = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8]

  func reset() { predicted = 0; index = 0 }

  private func decodeNibble(_ nibble: Int) -> Int16 {
    let step = Self.stepTable[index]
    var diff = step >> 3
    if nibble & 4 != 0 { diff += step }
    if nibble & 2 != 0 { diff += step >> 1 }
    if nibble & 1 != 0 { diff += step >> 2 }
    predicted = max(-32768, min(32767, predicted + (nibble & 8 != 0 ? -diff : diff)))
    index = max(0, min(88, index + Self.indexTable[nibble]))
    return Int16(predicted)
  }

  func encode(_ pcm: [Int16]) -> Data {
    var out = Data(capacity: (pcm.count + 1) / 2)
    var i = 0
    while i < pcm.count {
      let low = encodeSample(pcm[i])
      let high = i + 1 < pcm.count ? encodeSample(pcm[i + 1]) : 0
      out.append(UInt8(low | (high << 4)))
      i += 2
    }
    return out
  }

  private func encodeSample(_ sample: Int16) -> Int {
    let step = Self.stepTable[index]
    var delta = Int(sample) - predicted
    var nibble = 0
    if delta < 0 { nibble = 8; delta = -delta }
    if delta >= step { nibble |= 4; delta -= step }
    if delta >= step >> 1 { nibble |= 2; delta -= step >> 1 }
    if delta >= step >> 2 { nibble |= 1 }
    _ = decodeNibble(nibble)
    return nibble
  }

  func decode(_ data: Data) -> [Int16] {
    var out: [Int16] = []
    out.reserveCapacity(data.count * 2)
    for byte in data {
      out.append(decodeNibble(Int(byte & 0x0f)))
      out.append(decodeNibble(Int(byte >> 4)))
    }
    return out
  }
}

/// Captura/reprodução 16 kHz mono via AVAudioEngine, sessão voiceChat (AEC do iOS).
final class LupnexAudioEngineIOS {
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let encoder = AdpcmIOS()
  private let decoder = AdpcmIOS()
  private var capturing = false
  private var playing = false
  private let format = AVAudioFormat(
    commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!

  func startCapture(onPayload: @escaping (Data) -> Void) {
    guard !capturing else { return }
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
    try? session.setActive(true)
    let input = engine.inputNode
    let nativeFormat = input.outputFormat(forBus: 0)
    guard let converter = AVAudioConverter(from: nativeFormat, to: format) else { return }
    encoder.reset()
    input.installTap(onBus: 0, bufferSize: 1024, format: nativeFormat) { [weak self] buffer, _ in
      guard let self else { return }
      let capacity = AVAudioFrameCount(320)
      guard let converted = AVAudioPCMBuffer(pcmFormat: self.format, frameCapacity: capacity) else { return }
      var error: NSError?
      converter.convert(to: converted, error: &error) { _, status in
        status.pointee = .haveData
        return buffer
      }
      guard error == nil, let channel = converted.int16ChannelData else { return }
      let samples = Array(UnsafeBufferPointer(start: channel[0], count: Int(converted.frameLength)))
      if !samples.isEmpty { onPayload(self.encoder.encode(samples)) }
    }
    engine.prepare()
    try? engine.start()
    capturing = true
  }

  func stopCapture() {
    guard capturing else { return }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    capturing = false
  }

  func play(payload: Data) {
    if !playing {
      engine.attach(player)
      engine.connect(player, to: engine.mainMixerNode, format: format)
      try? engine.start()
      player.play()
      playing = true
      decoder.reset()
    }
    let samples = decoder.decode(payload)
    guard let buffer = AVAudioPCMBuffer(
      pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
      let channel = buffer.int16ChannelData else { return }
    buffer.frameLength = AVAudioFrameCount(samples.count)
    samples.withUnsafeBufferPointer { source in
      channel[0].update(from: source.baseAddress!, count: samples.count)
    }
    player.scheduleBuffer(buffer)
  }

  func stopPlayback() {
    player.stop()
    playing = false
  }
}
