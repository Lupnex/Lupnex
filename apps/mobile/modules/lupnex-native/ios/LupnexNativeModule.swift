import AVFoundation
import CryptoKit
import CoreBluetooth
import ExpoModulesCore

// LUPNEX iOS: BLE (central + peripheral GATT) e áudio PTT/chamada via
// AVAudioEngine. iOS não fala Bluetooth Classic/RFCOMM com Android — o caminho
// cross-platform é BLE. Código revisado, NÃO compilado (sem Mac neste ambiente).
private let serviceUUID = CBUUID(string: "6BA7B811-9DAD-11D1-80B4-00C04FD430C8")
private let rxUUID = CBUUID(string: "6BA7B812-9DAD-11D1-80B4-00C04FD430C8")
private let txUUID = CBUUID(string: "6BA7B813-9DAD-11D1-80B4-00C04FD430C8")

public class LupnexNativeModule: Module {
  private var central: CBCentralManager?
  private var peripheralManager: CBPeripheralManager?
  private var connectedPeripheral: CBPeripheral?
  private var rxCharacteristic: CBCharacteristic?
  private var txCharacteristic: CBMutableCharacteristic?
  private var discovered: [UUID: CBPeripheral] = [:]
  private var status = "Desconectado"
  private var reassembler = FrameReassembler()
  private let audio = LupnexAudioEngineIOS()
  private var audioSendKey: SymmetricKey?
  private var audioReceiveKey: SymmetricKey?
  private var audioSendCounter: UInt32 = 0

  public func definition() -> ModuleDefinition {
    Name("LupnexNative")

    Events("onStatus", "onMessage", "onError", "onFrame", "onDiscovered", "onAudioLevel")

    Function("getBondedDevices") { () -> [[String: String]] in
      // iOS não expõe lista de pareados; descoberta é via scan BLE.
      []
    }

    Function("startServer") {
      self.sendEvent("onError", ["message": "RFCOMM não existe no iOS; use Aguardar BLE"])
    }

    Function("connect") { (_: String) in
      self.sendEvent("onError", ["message": "RFCOMM não existe no iOS; use descoberta BLE"])
    }

    Function("startBleDiscovery") {
      self.ensureCentral()
      self.central?.scanForPeripherals(withServices: [serviceUUID])
      self.emitStatus("Procurando aparelhos LUPNEX (BLE)…", connected: false)
    }

    Function("stopBleDiscovery") {
      self.central?.stopScan()
      self.peripheralManager?.stopAdvertising()
    }

    Function("startBleServer") {
      self.ensurePeripheral()
      self.emitStatus("Aguardando conexão BLE…", connected: false)
    }

    Function("connectBle") { (address: String) in
      self.ensureCentral()
      guard let uuid = UUID(uuidString: address), let peripheral = self.discovered[uuid] else {
        self.sendEvent("onError", ["message": "Aparelho BLE não encontrado; procure de novo"])
        return
      }
      self.connectedPeripheral = peripheral
      peripheral.delegate = self
      self.central?.connect(peripheral)
    }

    Function("connectL2cap") { (_: String, _: Int) in
      self.sendEvent("onError", ["message": "L2CAP CoC iOS pendente de integração CBL2CAPChannel"])
    }

    Function("sendText") { (text: String) in
      self.sendFrameBytes(LnxFrameCodecIOS.encodeText(sequence: 0, text: text))
    }

    Function("sendFrame") { (frameBase64: String) in
      guard let data = Data(base64Encoded: frameBase64) else { return }
      self.sendFrameBytes(data)
    }

    Function("startPtt") { self.startEncryptedCapture() }
    Function("stopPtt") { self.audio.stopCapture() }
    Function("startCallAudio") { self.startEncryptedCapture() }
    Function("stopCallAudio") {
      self.audio.stopCapture()
      self.audio.stopPlayback()
    }

    Function("setAudioKeys") { (sendKeyBase64: String, receiveKeyBase64: String) in
      if let send = Data(base64Encoded: sendKeyBase64), let receive = Data(base64Encoded: receiveKeyBase64) {
        self.audioSendKey = SymmetricKey(data: send)
        self.audioReceiveKey = SymmetricKey(data: receive)
        self.audioSendCounter = 0
      }
    }

    Function("clearAudioKeys") {
      self.audioSendKey = nil
      self.audioReceiveKey = nil
      self.audioSendCounter = 0
    }

    Function("disconnect") {
      if let peripheral = self.connectedPeripheral {
        self.central?.cancelPeripheralConnection(peripheral)
      }
      self.connectedPeripheral = nil
      self.audio.stopCapture()
      self.audio.stopPlayback()
      self.emitStatus("Desconectado", connected: false)
    }

    Function("getStatus") { self.status }
  }

  private func emitStatus(_ text: String, connected: Bool, peerName: String? = nil) {
    status = text
    sendEvent("onStatus", ["status": text, "connected": connected, "peerName": peerName as Any])
  }

  private func ensureCentral() {
    if central == nil { central = CBCentralManager(delegate: self, queue: nil) }
  }

  private func ensurePeripheral() {
    if peripheralManager == nil {
      peripheralManager = CBPeripheralManager(delegate: self, queue: nil)
    }
  }

  private func nonceData(counter: UInt32) -> Data {
    var nonce = Data(count: 12)
    nonce[4] = UInt8(counter & 0xff)
    nonce[5] = UInt8((counter >> 8) & 0xff)
    nonce[6] = UInt8((counter >> 16) & 0xff)
    nonce[7] = UInt8((counter >> 24) & 0xff)
    return nonce
  }

  private func startEncryptedCapture() {
    guard audioSendKey != nil else {
      sendEvent("onError", ["message": "Áudio bloqueado: confirme o SAS para liberar a voz cifrada"])
      return
    }
    audio.startCapture { [weak self] payload in
      guard let self, let key = self.audioSendKey,
            let nonce = try? ChaChaPoly.Nonce(data: self.nonceData(counter: self.audioSendCounter)),
            let sealed = try? ChaChaPoly.seal(payload, using: key, nonce: nonce) else { return }
      var out = Data()
      let counter = self.audioSendCounter
      self.audioSendCounter += 1
      out.append(UInt8(counter & 0xff))
      out.append(UInt8((counter >> 8) & 0xff))
      out.append(UInt8((counter >> 16) & 0xff))
      out.append(UInt8((counter >> 24) & 0xff))
      out.append(sealed.ciphertext)
      out.append(sealed.tag)
      self.sendFrameBytes(LnxFrameCodecIOS.encodeAudio(payload: out))
    }
  }

  private func handleFrame(_ frame: LnxFrameIOS) {
    if frame.type == 2 { // AUDIO cifrado: direto ao motor, nunca ao JS
      guard frame.flags & 1 != 0, let key = audioReceiveKey, frame.payload.count > 4 + 16 else {
        sendEvent("onError", ["message": "Áudio em claro ou sem chave recusado"])
        return
      }
      let payload = frame.payload
      let counter = UInt32(payload[0]) | (UInt32(payload[1]) << 8) |
        (UInt32(payload[2]) << 16) | (UInt32(payload[3]) << 24)
      let ciphertext = payload.subdata(in: 4..<(payload.count - 16))
      let tag = payload.subdata(in: (payload.count - 16)..<payload.count)
      guard let nonce = try? ChaChaPoly.Nonce(data: nonceData(counter: counter)),
            let box = try? ChaChaPoly.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag),
            let plain = try? ChaChaPoly.open(box, using: key) else {
        sendEvent("onError", ["message": "Áudio cifrado inválido"])
        return
      }
      audio.play(payload: plain)
      return
    }
    sendEvent("onFrame", [
      "type": frame.type, "flags": frame.flags, "ttl": frame.ttl,
      "streamId": frame.streamId, "sequence": frame.sequence,
      "payloadBase64": frame.payload.base64EncodedString(),
    ])
  }

  private func sendFrameBytes(_ data: Data) {
    // Fragmenta por MTU negociado (write sem resposta no RX; notify no TX).
    if let peripheral = connectedPeripheral, let rx = rxCharacteristic {
      let limit = max(20, peripheral.maximumWriteValueLength(for: .withoutResponse))
      var offset = 0
      while offset < data.count {
        let end = min(offset + limit, data.count)
        peripheral.writeValue(data.subdata(in: offset..<end), for: rx, type: .withoutResponse)
        offset = end
      }
      return
    }
    if let manager = peripheralManager, let tx = txCharacteristic {
      var offset = 0
      let limit = 180
      while offset < data.count {
        let end = min(offset + limit, data.count)
        manager.updateValue(data.subdata(in: offset..<end), for: tx, onSubscribedCentrals: nil)
        offset = end
      }
      return
    }
    sendEvent("onError", ["message": "Nenhum transporte BLE ativo"])
  }
}

extension LupnexNativeModule: CBCentralManagerDelegate, CBPeripheralDelegate {
  public func centralManagerDidUpdateState(_ central: CBCentralManager) {
    if central.state != .poweredOn {
      sendEvent("onError", ["message": "Bluetooth indisponível no iOS"])
    }
  }

  public func centralManager(
    _ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
    advertisementData: [String: Any], rssi RSSI: NSNumber
  ) {
    discovered[peripheral.identifier] = peripheral
    sendEvent("onDiscovered", [
      "name": peripheral.name ?? peripheral.identifier.uuidString,
      "address": peripheral.identifier.uuidString,
      "rssi": RSSI.intValue,
    ])
  }

  public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
    peripheral.discoverServices([serviceUUID])
  }

  public func centralManager(
    _ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?
  ) {
    emitStatus("Desconectado", connected: false)
  }

  public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    peripheral.services?.forEach { peripheral.discoverCharacteristics([rxUUID, txUUID], for: $0) }
  }

  public func peripheral(
    _ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?
  ) {
    for characteristic in service.characteristics ?? [] {
      if characteristic.uuid == rxUUID { rxCharacteristic = characteristic }
      if characteristic.uuid == txUUID {
        peripheral.setNotifyValue(true, for: characteristic)
      }
    }
    emitStatus("Conectado (BLE): \(peripheral.name ?? "peer")", connected: true, peerName: peripheral.name)
  }

  public func peripheral(
    _ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?
  ) {
    guard let value = characteristic.value else { return }
    reassembler.feed(value) { [weak self] frame in self?.handleFrame(frame) }
  }
}

extension LupnexNativeModule: CBPeripheralManagerDelegate {
  public func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
    guard peripheral.state == .poweredOn else { return }
    let rx = CBMutableCharacteristic(
      type: rxUUID, properties: [.write, .writeWithoutResponse], value: nil, permissions: [.writeable])
    let tx = CBMutableCharacteristic(
      type: txUUID, properties: [.notify], value: nil, permissions: [.readable])
    txCharacteristic = tx
    let service = CBMutableService(type: serviceUUID, primary: true)
    service.characteristics = [rx, tx]
    peripheral.add(service)
    peripheral.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [serviceUUID]])
  }

  public func peripheralManager(
    _ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]
  ) {
    for request in requests {
      if let value = request.value {
        reassembler.feed(value) { [weak self] frame in self?.handleFrame(frame) }
      }
    }
    if let first = requests.first { peripheral.respond(to: first, withResult: .success) }
  }

  public func peripheralManager(
    _ peripheral: CBPeripheralManager, central: CBCentral,
    didSubscribeTo characteristic: CBCharacteristic
  ) {
    emitStatus("Conectado (BLE)", connected: true)
  }
}
