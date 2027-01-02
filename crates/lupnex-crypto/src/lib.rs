//! Handshake Noise XX e canal AEAD para streams confiáveis (por exemplo TCP/RFCOMM).
//!
//! Este crate ainda não está ligado ao app Android. A verificação SAS precisa ser
//! apresentada e confirmada pela UI antes de confiar no peer em uma integração real.

use snow::{params::NoiseParams, Builder, TransportState};
use std::io::{Read, Write};
use thiserror::Error;

const NOISE_PATTERN: &str = "Noise_XX_25519_ChaChaPoly_SHA256";
const MAX_HANDSHAKE_PACKET: usize = 4096;
const MAX_CIPHERTEXT: usize = 64 * 1024;

pub struct NoiseSession {
    transport: TransportState,
    handshake_hash: Vec<u8>,
}

impl NoiseSession {
    /// Cifra uma mensagem e retorna ciphertext + tag AEAD.
    pub fn encrypt(&mut self, plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
        let mut output = vec![0_u8; plaintext.len() + 64];
        let written = self.transport.write_message(plaintext, &mut output)?;
        output.truncate(written);
        Ok(output)
    }

    /// Autentica e decifra uma mensagem recebida.
    pub fn decrypt(&mut self, ciphertext: &[u8]) -> Result<Vec<u8>, CryptoError> {
        let mut output = vec![0_u8; ciphertext.len()];
        let written = self.transport.read_message(ciphertext, &mut output)?;
        output.truncate(written);
        Ok(output)
    }

    /// Código curto derivado do handshake hash. Deve ser comparado fora de banda
    /// nos dois aparelhos; não é confirmação automática de identidade.
    pub fn sas_code(&self) -> String {
        let mut first = [0_u8; 4];
        let count = self.handshake_hash.len().min(first.len());
        first[..count].copy_from_slice(&self.handshake_hash[..count]);
        let value = u32::from_be_bytes(first) % 1_000_000;
        format!("{value:06}")
    }
}

pub struct NoiseXX;

impl NoiseXX {
    /// Executa os três voos Noise XX como iniciador em um stream bidirecional.
    pub fn initiate<S: Read + Write>(stream: &mut S) -> Result<NoiseSession, CryptoError> {
        let params: NoiseParams = NOISE_PATTERN
            .parse()
            .map_err(|_| CryptoError::InvalidPattern)?;
        let builder = Builder::new(params);
        let keypair = builder.generate_keypair()?;
        let mut handshake = builder
            .local_private_key(&keypair.private)
            .build_initiator()?;
        let mut buffer = vec![0_u8; MAX_HANDSHAKE_PACKET];
        let written = handshake.write_message(&[], &mut buffer)?;
        write_packet(stream, &buffer[..written])?;

        let response = read_packet(stream)?;
        let mut payload = vec![0_u8; MAX_HANDSHAKE_PACKET];
        handshake.read_message(&response, &mut payload)?;

        let written = handshake.write_message(&[], &mut buffer)?;
        write_packet(stream, &buffer[..written])?;

        let handshake_hash = handshake.get_handshake_hash().to_vec();
        let transport = handshake.into_transport_mode()?;
        Ok(NoiseSession {
            transport,
            handshake_hash,
        })
    }

    /// Executa os três voos Noise XX como respondente em um stream bidirecional.
    pub fn respond<S: Read + Write>(stream: &mut S) -> Result<NoiseSession, CryptoError> {
        let params: NoiseParams = NOISE_PATTERN
            .parse()
            .map_err(|_| CryptoError::InvalidPattern)?;
        let builder = Builder::new(params);
        let keypair = builder.generate_keypair()?;
        let mut handshake = builder
            .local_private_key(&keypair.private)
            .build_responder()?;
        let first = read_packet(stream)?;
        let mut payload = vec![0_u8; MAX_HANDSHAKE_PACKET];
        handshake.read_message(&first, &mut payload)?;

        let mut buffer = vec![0_u8; MAX_HANDSHAKE_PACKET];
        let written = handshake.write_message(&[], &mut buffer)?;
        write_packet(stream, &buffer[..written])?;

        let third = read_packet(stream)?;
        handshake.read_message(&third, &mut payload)?;

        let handshake_hash = handshake.get_handshake_hash().to_vec();
        let transport = handshake.into_transport_mode()?;
        Ok(NoiseSession {
            transport,
            handshake_hash,
        })
    }
}

fn write_packet<W: Write>(stream: &mut W, packet: &[u8]) -> Result<(), CryptoError> {
    if packet.len() > MAX_HANDSHAKE_PACKET || packet.len() > u16::MAX as usize {
        return Err(CryptoError::PacketTooLarge(packet.len()));
    }
    stream.write_all(&(packet.len() as u16).to_be_bytes())?;
    stream.write_all(packet)?;
    stream.flush()?;
    Ok(())
}

fn read_packet<R: Read>(stream: &mut R) -> Result<Vec<u8>, CryptoError> {
    let mut length = [0_u8; 2];
    stream.read_exact(&mut length)?;
    let size = u16::from_be_bytes(length) as usize;
    if size == 0 || size > MAX_HANDSHAKE_PACKET || size > MAX_CIPHERTEXT {
        return Err(CryptoError::PacketTooLarge(size));
    }
    let mut packet = vec![0_u8; size];
    stream.read_exact(&mut packet)?;
    Ok(packet)
}

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("padrão Noise inválido")]
    InvalidPattern,
    #[error("pacote Noise tem tamanho inválido: {0}")]
    PacketTooLarge(usize),
    #[error("erro de I/O: {0}")]
    Io(#[from] std::io::Error),
    #[error("erro Noise: {0}")]
    Noise(#[from] snow::Error),
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, thread};

    #[test]
    fn noise_xx_handshake_and_aead_round_trip() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let responder = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            NoiseXX::respond(&mut stream).unwrap()
        });

        let mut initiator_stream = std::net::TcpStream::connect(address).unwrap();
        let mut initiator = NoiseXX::initiate(&mut initiator_stream).unwrap();
        let mut responder = responder.join().unwrap();

        assert_eq!(initiator.sas_code(), responder.sas_code());
        let ciphertext = initiator.encrypt(b"mensagem secreta").unwrap();
        let plaintext = responder.decrypt(&ciphertext).unwrap();
        assert_eq!(plaintext, b"mensagem secreta");
    }
}
