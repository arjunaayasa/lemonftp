use crate::local::LocalEntry;
use crate::{EntryKind, RemoteEntry};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiffStatus {
    OnlyLocal,
    OnlyRemote,
    NewerLocal,
    NewerRemote,
    SizeMismatch,
    Identical,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffEntry {
    pub name: String,
    pub kind: EntryKind,
    pub status: DiffStatus,
    pub local_size: Option<u64>,
    pub remote_size: Option<u64>,
    pub local_modified_unix: Option<i64>,
    pub remote_modified_unix: Option<i64>,
}

/// Compares local and remote directory listings by entry name, size, and modification time.
pub fn compare_directories(local: &[LocalEntry], remote: &[RemoteEntry]) -> Vec<DiffEntry> {
    let mut local_map: BTreeMap<String, &LocalEntry> = BTreeMap::new();
    for item in local {
        local_map.insert(item.name.clone(), item);
    }

    let mut remote_map: BTreeMap<String, &RemoteEntry> = BTreeMap::new();
    for item in remote {
        remote_map.insert(item.name.clone(), item);
    }

    let mut names: BTreeMap<String, ()> = BTreeMap::new();
    for name in local_map.keys() {
        names.insert(name.clone(), ());
    }
    for name in remote_map.keys() {
        names.insert(name.clone(), ());
    }

    let mut diffs = Vec::with_capacity(names.len());
    for name in names.into_keys() {
        match (local_map.get(&name), remote_map.get(&name)) {
            (Some(l), None) => diffs.push(DiffEntry {
                name,
                kind: l.kind,
                status: DiffStatus::OnlyLocal,
                local_size: Some(l.size),
                remote_size: None,
                local_modified_unix: l.modified_unix,
                remote_modified_unix: None,
            }),
            (None, Some(r)) => diffs.push(DiffEntry {
                name,
                kind: r.kind,
                status: DiffStatus::OnlyRemote,
                local_size: None,
                remote_size: Some(r.size),
                local_modified_unix: None,
                remote_modified_unix: r.modified_unix,
            }),
            (Some(l), Some(r)) => {
                let status = if l.kind == EntryKind::Directory && r.kind == EntryKind::Directory {
                    DiffStatus::Identical
                } else {
                    classify_file_diff(l.size, r.size, l.modified_unix, r.modified_unix)
                };
                diffs.push(DiffEntry {
                    name,
                    kind: l.kind,
                    status,
                    local_size: Some(l.size),
                    remote_size: Some(r.size),
                    local_modified_unix: l.modified_unix,
                    remote_modified_unix: r.modified_unix,
                });
            }
            (None, None) => {}
        }
    }

    diffs
}

fn classify_file_diff(
    local_size: u64,
    remote_size: u64,
    local_mtime: Option<i64>,
    remote_mtime: Option<i64>,
) -> DiffStatus {
    // Allow 2-second mtime tolerance because FAT/FTP timestamps often round to 2s granularity.
    const MTIME_TOLERANCE_SECS: i64 = 2;

    if let (Some(lm), Some(rm)) = (local_mtime, remote_mtime) {
        if lm > rm + MTIME_TOLERANCE_SECS {
            return DiffStatus::NewerLocal;
        }
        if rm > lm + MTIME_TOLERANCE_SECS {
            return DiffStatus::NewerRemote;
        }
    }

    if local_size != remote_size {
        DiffStatus::SizeMismatch
    } else {
        DiffStatus::Identical
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_only_local_only_remote_newer_and_size_diff() {
        let local = vec![
            LocalEntry {
                name: "only-local.txt".to_string(),
                path: "/local/only-local.txt".to_string(),
                kind: EntryKind::File,
                size: 100,
                modified_unix: Some(1_000),
                file_type: "TXT File".to_string(),
            },
            LocalEntry {
                name: "app.js".to_string(),
                path: "/local/app.js".to_string(),
                kind: EntryKind::File,
                size: 500,
                modified_unix: Some(2_000),
                file_type: "JS File".to_string(),
            },
            LocalEntry {
                name: "same.md".to_string(),
                path: "/local/same.md".to_string(),
                kind: EntryKind::File,
                size: 300,
                modified_unix: Some(1_000),
                file_type: "MD File".to_string(),
            },
        ];

        let remote = vec![
            RemoteEntry {
                name: "only-remote.log".to_string(),
                path: "/remote/only-remote.log".to_string(),
                kind: EntryKind::File,
                size: 50,
                modified_unix: Some(1_000),
                mode: Some(0o644),
                owner: None,
                link_target: None,
            },
            RemoteEntry {
                name: "app.js".to_string(),
                path: "/remote/app.js".to_string(),
                kind: EntryKind::File,
                size: 480,
                modified_unix: Some(1_900),
                mode: Some(0o644),
                owner: None,
                link_target: None,
            },
            RemoteEntry {
                name: "same.md".to_string(),
                path: "/remote/same.md".to_string(),
                kind: EntryKind::File,
                size: 300,
                modified_unix: Some(1_001),
                mode: Some(0o644),
                owner: None,
                link_target: None,
            },
        ];

        let diffs = compare_directories(&local, &remote);
        assert_eq!(diffs.len(), 4);
        assert_eq!(
            diffs
                .iter()
                .find(|d| d.name == "only-local.txt")
                .unwrap()
                .status,
            DiffStatus::OnlyLocal
        );
        assert_eq!(
            diffs
                .iter()
                .find(|d| d.name == "only-remote.log")
                .unwrap()
                .status,
            DiffStatus::OnlyRemote
        );
        assert_eq!(
            diffs.iter().find(|d| d.name == "app.js").unwrap().status,
            DiffStatus::NewerLocal
        );
        assert_eq!(
            diffs.iter().find(|d| d.name == "same.md").unwrap().status,
            DiffStatus::Identical
        );
    }
}
