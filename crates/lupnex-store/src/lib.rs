//! Adapter SQLite simples para mensagens locais. Criptografia em repouso ainda não está integrada.

use lupnex_core::{MessageStorePort, PortError};
use lupnex_domain::{Message, PeerId};
use rusqlite::{params, Connection};
use std::sync::Mutex;
use thiserror::Error;

pub struct SqliteMessageStore {
    connection: Mutex<Connection>,
}

impl SqliteMessageStore {
    pub fn open(path: impl AsRef<std::path::Path>) -> Result<Self, StoreError> {
        let connection = Connection::open(path)?;
        Self::from_connection(connection)
    }

    pub fn in_memory() -> Result<Self, StoreError> {
        Self::from_connection(Connection::open_in_memory()?)
    }

    fn from_connection(connection: Connection) -> Result<Self, StoreError> {
        connection.execute_batch(
            "CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY,
                sender BLOB NOT NULL CHECK(length(sender) = 16),
                recipient BLOB CHECK(recipient IS NULL OR length(recipient) = 16),
                body TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient);",
        )?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }
}

impl MessageStorePort for SqliteMessageStore {
    fn save(&self, message: &Message) -> Result<(), PortError> {
        let id = i64::try_from(message.id)
            .map_err(|_| PortError("id fora do intervalo SQLite".into()))?;
        let created_at = i64::try_from(message.created_at_ms)
            .map_err(|_| PortError("timestamp fora do intervalo SQLite".into()))?;
        let recipient = message.recipient.map(|peer| peer.as_bytes().to_vec());
        let connection = self
            .connection
            .lock()
            .map_err(|_| PortError("mutex SQLite envenenado".into()))?;
        connection
            .execute(
                "INSERT OR REPLACE INTO messages (id, sender, recipient, body, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    id,
                    message.sender.as_bytes().as_slice(),
                    recipient,
                    message.body,
                    created_at
                ],
            )
            .map_err(|error| PortError(error.to_string()))?;
        Ok(())
    }

    fn list_for_peer(&self, peer: PeerId) -> Result<Vec<Message>, PortError> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| PortError("mutex SQLite envenenado".into()))?;
        let mut statement = connection
            .prepare(
                "SELECT id, sender, recipient, body, created_at_ms
             FROM messages WHERE recipient = ?1 OR sender = ?1 ORDER BY created_at_ms ASC",
            )
            .map_err(|error| PortError(error.to_string()))?;
        let rows = statement
            .query_map(params![peer.as_bytes().as_slice()], |row| {
                let sender: Vec<u8> = row.get(1)?;
                let recipient: Option<Vec<u8>> = row.get(2)?;
                let sender_array: [u8; 16] = sender.try_into().map_err(|_| {
                    rusqlite::Error::FromSqlConversionFailure(
                        1,
                        rusqlite::types::Type::Blob,
                        Box::new(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            "invalid sender id",
                        )),
                    )
                })?;
                let recipient = recipient
                    .map(|bytes| {
                        <[u8; 16]>::try_from(bytes)
                            .map(PeerId::from_bytes)
                            .map_err(|_| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    2,
                                    rusqlite::types::Type::Blob,
                                    Box::new(std::io::Error::new(
                                        std::io::ErrorKind::InvalidData,
                                        "invalid recipient id",
                                    )),
                                )
                            })
                    })
                    .transpose()?;
                Ok(Message {
                    id: row.get::<_, i64>(0)? as u64,
                    sender: PeerId::from_bytes(sender_array),
                    recipient,
                    body: row.get(3)?,
                    created_at_ms: row.get::<_, i64>(4)? as u64,
                })
            })
            .map_err(|error| PortError(error.to_string()))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| PortError(error.to_string()))
    }
}

#[derive(Debug, Error)]
pub enum StoreError {
    #[error("erro SQLite: {0}")]
    Sqlite(#[from] rusqlite::Error),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persists_and_reads_message() {
        let store = SqliteMessageStore::in_memory().unwrap();
        let peer_a = PeerId::from_bytes([1; 16]);
        let peer_b = PeerId::from_bytes([2; 16]);
        let message = Message::new(7, peer_a, Some(peer_b), "oi".into(), 123).unwrap();
        store.save(&message).unwrap();
        let found = store.list_for_peer(peer_b).unwrap();
        assert_eq!(found, vec![message]);
    }
}
