//! Frame LNX1: header fixo de 8 bytes seguido pelo payload.

use thiserror::Error;

pub const PROTOCOL_VERSION: u8 = 1;
pub const HEADER_LEN: usize = 8;
pub const MAX_PAYLOAD_LEN: usize = u16::MAX as usize;

pub mod flags {
    pub const ENCRYPTED: u8 = 1 << 0;
    pub const NEEDS_ACK: u8 = 1 << 1;
    pub const LAST_FRAGMENT: u8 = 1 << 2;
    pub const PRIORITY: u8 = 1 << 3;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum FrameType {
    Text = 1,
    Audio = 2,
    Control = 3,
    Ack = 4,
    Relay = 5,
}

impl TryFrom<u8> for FrameType {
    type Error = FrameError;

    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            1 => Ok(Self::Text),
            2 => Ok(Self::Audio),
            3 => Ok(Self::Control),
            4 => Ok(Self::Ack),
            5 => Ok(Self::Relay),
            other => Err(FrameError::UnknownType(other)),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub frame_type: FrameType,
    pub flags: u8,
    pub ttl: u8,
    pub stream_id: u8,
    pub sequence: u16,
    pub payload: Vec<u8>,
}

impl Frame {
    pub fn new(frame_type: FrameType, sequence: u16, payload: Vec<u8>) -> Result<Self, FrameError> {
        if payload.len() > MAX_PAYLOAD_LEN {
            return Err(FrameError::PayloadTooLarge(payload.len()));
        }
        Ok(Self {
            frame_type,
            flags: 0,
            ttl: 1,
            stream_id: if frame_type == FrameType::Text { 1 } else { 0 },
            sequence,
            payload,
        })
    }

    pub fn text(sequence: u16, text: &str) -> Result<Self, FrameError> {
        let frame = Self::new(FrameType::Text, sequence, text.as_bytes().to_vec())?;
        Ok(frame)
    }

    pub fn encode(&self) -> Result<Vec<u8>, FrameError> {
        if self.payload.len() > MAX_PAYLOAD_LEN {
            return Err(FrameError::PayloadTooLarge(self.payload.len()));
        }
        let mut out = Vec::with_capacity(HEADER_LEN + self.payload.len());
        out.push((PROTOCOL_VERSION << 4) | (self.frame_type as u8 & 0x0f));
        out.push(self.flags);
        out.push(self.ttl);
        out.push(self.stream_id);
        out.extend_from_slice(&self.sequence.to_le_bytes());
        out.extend_from_slice(&(self.payload.len() as u16).to_le_bytes());
        out.extend_from_slice(&self.payload);
        Ok(out)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, FrameError> {
        if bytes.len() < HEADER_LEN {
            return Err(FrameError::TruncatedHeader(bytes.len()));
        }
        let version = bytes[0] >> 4;
        if version != PROTOCOL_VERSION {
            return Err(FrameError::UnsupportedVersion(version));
        }
        let frame_type = FrameType::try_from(bytes[0] & 0x0f)?;
        let sequence = u16::from_le_bytes([bytes[4], bytes[5]]);
        let payload_len = u16::from_le_bytes([bytes[6], bytes[7]]) as usize;
        let expected = HEADER_LEN + payload_len;
        if bytes.len() != expected {
            return Err(FrameError::LengthMismatch {
                expected,
                actual: bytes.len(),
            });
        }
        Ok(Self {
            frame_type,
            flags: bytes[1],
            ttl: bytes[2],
            stream_id: bytes[3],
            sequence,
            payload: bytes[HEADER_LEN..].to_vec(),
        })
    }

    pub fn text_body(&self) -> Result<&str, FrameError> {
        if self.frame_type != FrameType::Text {
            return Err(FrameError::NotTextFrame);
        }
        std::str::from_utf8(&self.payload).map_err(|_| FrameError::InvalidUtf8)
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum FrameError {
    #[error("header truncado: {0} bytes recebidos")]
    TruncatedHeader(usize),
    #[error("versão LNX1 não suportada: {0}")]
    UnsupportedVersion(u8),
    #[error("tipo de frame desconhecido: {0}")]
    UnknownType(u8),
    #[error("tamanho anunciado {expected} difere do tamanho recebido {actual}")]
    LengthMismatch { expected: usize, actual: usize },
    #[error("payload excede limite: {0} bytes")]
    PayloadTooLarge(usize),
    #[error("frame não é do tipo TEXT")]
    NotTextFrame,
    #[error("payload TEXT não é UTF-8 válido")]
    InvalidUtf8,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_frame_round_trip() {
        let frame = Frame::text(513, "Olá, LUPNEX 👋").unwrap();
        let encoded = frame.encode().unwrap();
        let decoded = Frame::decode(&encoded).unwrap();
        assert_eq!(decoded, frame);
        assert_eq!(decoded.text_body().unwrap(), "Olá, LUPNEX 👋");
    }

    #[test]
    fn rejects_short_header() {
        assert_eq!(
            Frame::decode(&[0, 1, 2]),
            Err(FrameError::TruncatedHeader(3))
        );
    }

    #[test]
    fn rejects_wrong_payload_length() {
        let mut bytes = Frame::text(1, "oi").unwrap().encode().unwrap();
        bytes.pop();
        assert!(matches!(
            Frame::decode(&bytes),
            Err(FrameError::LengthMismatch { .. })
        ));
    }

    #[test]
    fn rejects_unknown_version() {
        let mut bytes = Frame::text(1, "oi").unwrap().encode().unwrap();
        bytes[0] = (2 << 4) | 1;
        assert_eq!(
            Frame::decode(&bytes),
            Err(FrameError::UnsupportedVersion(2))
        );
    }
}
