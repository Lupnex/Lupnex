//! Entidades puras do domínio LUPNEX. Este crate não conhece Bluetooth, SQLite ou UI.

use thiserror::Error;

pub const MAX_MESSAGE_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct PeerId([u8; 16]);

impl PeerId {
    pub const fn from_bytes(bytes: [u8; 16]) -> Self {
        Self(bytes)
    }

    pub const fn as_bytes(&self) -> &[u8; 16] {
        &self.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub id: u64,
    pub sender: PeerId,
    pub recipient: Option<PeerId>,
    pub body: String,
    pub created_at_ms: u64,
}

impl Message {
    pub fn new(
        id: u64,
        sender: PeerId,
        recipient: Option<PeerId>,
        body: String,
        created_at_ms: u64,
    ) -> Result<Self, DomainError> {
        if body.trim().is_empty() {
            return Err(DomainError::EmptyMessage);
        }
        if body.len() > MAX_MESSAGE_BYTES {
            return Err(DomainError::MessageTooLarge {
                actual: body.len(),
                max: MAX_MESSAGE_BYTES,
            });
        }
        Ok(Self {
            id,
            sender,
            recipient,
            body,
            created_at_ms,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionState {
    Disconnected,
    Discovering,
    Connecting,
    Handshaking,
    Connected,
    Closing,
}

impl SessionState {
    pub fn can_transition_to(self, next: Self) -> bool {
        use SessionState::*;
        matches!(
            (self, next),
            (Disconnected, Discovering)
                | (Disconnected, Connecting)
                | (Discovering, Disconnected)
                | (Discovering, Connecting)
                | (Connecting, Disconnected)
                | (Connecting, Handshaking)
                | (Handshaking, Connected)
                | (Handshaking, Disconnected)
                | (Connected, Closing)
                | (Connected, Disconnected)
                | (Closing, Disconnected)
        )
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum DomainError {
    #[error("a mensagem não pode estar vazia")]
    EmptyMessage,
    #[error("mensagem tem {actual} bytes; limite é {max}")]
    MessageTooLarge { actual: usize, max: usize },
}

#[cfg(test)]
mod tests {
    use super::*;

    fn peer() -> PeerId {
        PeerId::from_bytes([7; 16])
    }

    #[test]
    fn message_rejects_blank_body() {
        let result = Message::new(1, peer(), None, "  \n".into(), 10);
        assert_eq!(result, Err(DomainError::EmptyMessage));
    }

    #[test]
    fn message_accepts_valid_body() {
        let message = Message::new(1, peer(), None, "olá".into(), 10).unwrap();
        assert_eq!(message.body, "olá");
    }

    #[test]
    fn session_rejects_skipping_handshake() {
        assert!(!SessionState::Connecting.can_transition_to(SessionState::Connected));
        assert!(SessionState::Handshaking.can_transition_to(SessionState::Connected));
    }
}
