//! The host's address book: how a host finds the cluster it belongs to.
//!
//! The address book is transport, not protocol. It is not a secret and does
//! not invalidate the system: it finds the cluster, it does not define
//! membership. Membership is decided by the replicated log and the
//! view-change traffic, which stay exact; only members answer with votes,
//! and only a host holding the key can take part (non-Byzantine, encrypted,
//! integrity-checked), so broadcasting to the book is safe.

use std::collections::BTreeSet;
use std::path::PathBuf;

/// Environment variable naming a file of host names, one per line or
/// separated by whitespace or commas, the operator keeps current when hosts
/// are added or removed. The file is re-read on every tick, so a reload
/// needs no restart.
pub const OPERATOR_FILE: &str = "MAELSTROM_UVR_ADDRESS_BOOK";

/// Every host this host knows about: the static configuration it started
/// with, everything it has learned since startup (committed membership,
/// peers it has seen), and what the operator supplies.
#[derive(Debug, Default)]
pub(super) struct AddressBook {
    /// The roster the host was initialised with: the static configuration.
    static_roster: BTreeSet<String>,
    /// Hosts learned since startup.
    learned: BTreeSet<String>,
    /// Names last read from the operator's file.
    operator: BTreeSet<String>,
}

impl AddressBook {
    /// Creates the book over the static configuration.
    pub(super) fn new(static_roster: impl IntoIterator<Item = String>) -> AddressBook {
        AddressBook {
            static_roster: static_roster.into_iter().collect(),
            ..AddressBook::default()
        }
    }

    /// Records a host learned since startup.
    pub(super) fn learn(&mut self, name: impl Into<String>) {
        self.learned.insert(name.into());
    }

    /// Re-reads the operator's file. An absent or unreadable file supplies
    /// nothing and leaves the last reading in place; a change is reported.
    pub(super) fn reload(&mut self) {
        let Some(path) = std::env::var_os(OPERATOR_FILE) else {
            return;
        };
        let read = std::fs::read_to_string(PathBuf::from(path));
        let names = match read {
            Ok(text) => text
                .split(|character: char| character.is_whitespace() || character == ',')
                .filter(|name| !name.is_empty())
                .map(str::to_owned)
                .collect::<BTreeSet<_>>(),
            Err(reason) => {
                host_log!(
                    "address book",
                    "the operator's file cannot be read: {reason}"
                );
                return;
            }
        };
        if names != self.operator {
            host_log!(
                "address book",
                "the operator supplies {}",
                names.iter().cloned().collect::<Vec<_>>().join(" ")
            );
            self.operator = names;
        }
    }

    /// Every host in the book, each once, in name order.
    pub(super) fn names(&self) -> Vec<String> {
        self.static_roster
            .iter()
            .chain(&self.learned)
            .chain(&self.operator)
            .map(String::as_str)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .map(str::to_owned)
            .collect()
    }
}
