//! Casos de uso e portas. Adaptadores concretos ficam em crates externos ou nos shells.

use lupnex_domain::{Message, PeerId};
use lupnex_protocol::{Frame, FrameError};
use thiserror::Error;

pub trait TransportPort {
    fn send(&self, peer: PeerId, bytes: &[u8]) -> Result<(), PortError>;
}

pub trait MessageStorePort {
    fn save(&self, message: &Message) -> Result<(), PortError>;
    fn list_for_peer(&self, peer: PeerId) -> Result<Vec<Message>, PortError>;
}

pub trait ClockPort {
    fn now_ms(&self) -> u64;
}

pub trait MessageIdPort {
    fn next_id(&self) -> u64;
}

pub struct SendTextUseCase<T, S, C, I> {
    transport: T,
    store: S,
    clock: C,
    ids: I,
    local_peer: PeerId,
}

impl<T, S, C, I> SendTextUseCase<T, S, C, I>
where
    T: TransportPort,
    S: MessageStorePort,
    C: ClockPort,
    I: MessageIdPort,
{
    pub fn new(transport: T, store: S, clock: C, ids: I, local_peer: PeerId) -> Self {
        Self {
            transport,
            store,
            clock,
            ids,
            local_peer,
        }
    }

    pub fn execute(&self, peer: PeerId, body: String) -> Result<Message, UseCaseError> {
        let message = Message::new(
            self.ids.next_id(),
            self.local_peer,
            Some(peer),
            body,
            self.clock.now_ms(),
        )?;
        let frame = Frame::text(message.id as u16, &message.body)?;
        let encoded = frame.encode()?;
        self.transport.send(peer, &encoded)?;
        self.store.save(&message)?;
        Ok(message)
    }
}

#[derive(Debug, Error)]
pub enum UseCaseError {
    #[error(transparent)]
    Domain(#[from] lupnex_domain::DomainError),
    #[error(transparent)]
    Frame(#[from] FrameError),
    #[error(transparent)]
    Port(#[from] PortError),
}

#[derive(Debug, Error)]
#[error("falha em adapter: {0}")]
pub struct PortError(pub String);
