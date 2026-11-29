use crate::{EntryKind, VfsError};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalRoot {
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalEntry {
    pub name: String,
    pub path: String,
    pub kind: EntryKind,
    pub size: u64,
    pub modified_unix: Option<i64>,
    pub file_type: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalDirListing {
    pub current_path: String,
    pub parent_path: Option<String>,
    pub entries: Vec<LocalEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FilePreview {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub is_binary: bool,
    pub truncated: bool,
    pub line_count: usize,
    pub content: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EditableFile {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub is_binary: bool,
    pub content: String,
}

pub fn default_home_dir() -> PathBuf {
    #[cfg(windows)]
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let candidate = PathBuf::from(profile);
        if candidate.is_dir() {
            return candidate;
        }
    }

    #[cfg(not(windows))]
    if let Ok(home) = std::env::var("HOME") {
        let candidate = PathBuf::from(home);
        if candidate.is_dir() {
            return candidate;
        }
    }

    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

pub fn list_local_roots() -> Vec<LocalRoot> {
    let mut roots = Vec::new();
    let home = default_home_dir();
    roots.push(LocalRoot {
        label: "Home".to_string(),
        path: home.to_string_lossy().into_owned(),
    });

    #[cfg(windows)]
    {
        for letter in b'A'..=b'Z' {
            let drive = format!("{}:\\", letter as char);
            if Path::new(&drive).exists() {
                roots.push(LocalRoot {
                    label: format!("{}:", letter as char),
                    path: drive,
                });
            }
        }
    }

    #[cfg(not(windows))]
    {
        roots.push(LocalRoot {
            label: "/".to_string(),
            path: "/".to_string(),
        });
    }

    roots
}

pub fn list_local_dir(path: &str) -> Result<LocalDirListing, VfsError> {
    let target = if path.trim().is_empty() {
        default_home_dir()
    } else {
        PathBuf::from(path)
    };

    let metadata = fs::metadata(&target).map_err(|err| map_fs_error(&target, err))?;
    if !metadata.is_dir() {
        return Err(VfsError::InvalidInput(format!(
            "path is not a directory: {}",
            target.display()
        )));
    }

    let read_dir = fs::read_dir(&target).map_err(|err| map_fs_error(&target, err))?;
    let mut entries = Vec::new();

    for item in read_dir {
        let Ok(dir_entry) = item else {
            continue;
        };
        let entry_path = dir_entry.path();
        let name = dir_entry.file_name().to_string_lossy().into_owned();
        let Ok(file_type) = dir_entry.file_type() else {
            continue;
        };

        let kind = if file_type.is_symlink() {
            EntryKind::Symlink
        } else if file_type.is_dir() {
            EntryKind::Directory
        } else {
            EntryKind::File
        };

        let meta = dir_entry.metadata().ok();
        let size = if kind == EntryKind::Directory {
            0
        } else {
            meta.as_ref().map(|m| m.len()).unwrap_or(0)
        };
        let modified_unix = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64);

        entries.push(LocalEntry {
            file_type: describe_local_type(kind, &entry_path),
            name,
            path: entry_path.to_string_lossy().into_owned(),
            kind,
            size,
            modified_unix,
        });
    }

    entries.sort_by(|a, b| {
        let rank_a = usize::from(a.kind != EntryKind::Directory);
        let rank_b = usize::from(b.kind != EntryKind::Directory);
        rank_a
            .cmp(&rank_b)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let parent_path = target.parent().and_then(|p| {
        let s = p.to_string_lossy().into_owned();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    });

    Ok(LocalDirListing {
        current_path: target.to_string_lossy().into_owned(),
        parent_path,
        entries,
    })
}

pub fn read_local_preview(path: &str, max_bytes: usize) -> Result<FilePreview, VfsError> {
    let target = Path::new(path);
    let meta = fs::metadata(target).map_err(|err| map_fs_error(target, err))?;
    if !meta.is_file() {
        return Err(VfsError::InvalidInput(
            "preview requires a regular file".to_string(),
        ));
    }

    let size = meta.len();
    let cap = max_bytes.clamp(512, 65_536);
    let mut file = File::open(target).map_err(|err| map_fs_error(target, err))?;
    let mut buf = Vec::with_capacity(cap.min(size as usize));
    file.by_ref()
        .take(cap as u64)
        .read_to_end(&mut buf)
        .map_err(|err| map_fs_error(target, err))?;

    let is_binary = buf.contains(&0);
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string());

    if is_binary {
        return Ok(FilePreview {
            path: path.to_string(),
            name,
            size,
            is_binary: true,
            truncated: size > cap as u64,
            line_count: 0,
            content: None,
        });
    }

    let text = String::from_utf8_lossy(&buf).into_owned();
    let line_count = text.lines().count();
    Ok(FilePreview {
        path: path.to_string(),
        name,
        size,
        is_binary: false,
        truncated: size > cap as u64,
        line_count,
        content: Some(text),
    })
}

pub fn read_local_text(path: &str, max_bytes: usize) -> Result<EditableFile, VfsError> {
    let target = Path::new(path);
    let meta = fs::metadata(target).map_err(|err| map_fs_error(target, err))?;
    if !meta.is_file() {
        return Err(VfsError::InvalidInput(
            "code editor requires a regular file".to_string(),
        ));
    }

    let size = meta.len();
    let cap = max_bytes.clamp(1024, 4 * 1024 * 1024);
    if size > cap as u64 {
        return Err(VfsError::InvalidInput(format!(
            "file size ({size} bytes) exceeds the {} MB editor limit",
            cap / (1024 * 1024)
        )));
    }

    let buf = fs::read(target).map_err(|err| map_fs_error(target, err))?;
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string());

    if buf.contains(&0) {
        return Ok(EditableFile {
            path: path.to_string(),
            name,
            size,
            is_binary: true,
            content: String::new(),
        });
    }

    let content = String::from_utf8_lossy(&buf).into_owned();
    Ok(EditableFile {
        path: path.to_string(),
        name,
        size,
        is_binary: false,
        content,
    })
}

pub fn write_local_text(path: &str, content: &str) -> Result<u64, VfsError> {
    let target = Path::new(path);
    if target.is_dir() {
        return Err(VfsError::InvalidInput(
            "cannot overwrite a directory with text content".to_string(),
        ));
    }
    let bytes = content.as_bytes();
    fs::write(target, bytes).map_err(|err| map_fs_error(target, err))?;
    Ok(bytes.len() as u64)
}

pub fn local_mkdir(parent: &str, name: &str) -> Result<String, VfsError> {
    validate_single_segment(name)?;
    let target = Path::new(parent).join(name);
    if target.exists() {
        return Err(VfsError::AlreadyExists(
            target.to_string_lossy().into_owned(),
        ));
    }
    fs::create_dir(&target).map_err(|err| map_fs_error(&target, err))?;
    Ok(target.to_string_lossy().into_owned())
}

pub fn local_rename(from: &str, new_name: &str) -> Result<String, VfsError> {
    validate_single_segment(new_name)?;
    let source = Path::new(from);
    if !source.exists() {
        return Err(VfsError::NotFound(from.to_string()));
    }
    let parent = source
        .parent()
        .ok_or_else(|| VfsError::InvalidInput("cannot rename root directory".to_string()))?;
    let target = parent.join(new_name);
    if target.exists() {
        return Err(VfsError::AlreadyExists(
            target.to_string_lossy().into_owned(),
        ));
    }
    fs::rename(source, &target).map_err(|err| map_fs_error(&target, err))?;
    Ok(target.to_string_lossy().into_owned())
}

pub fn local_move(from: &str, to: &str) -> Result<String, VfsError> {
    let source = Path::new(from);
    if !source.exists() && fs::symlink_metadata(source).is_err() {
        return Err(VfsError::NotFound(from.to_string()));
    }
    let raw_target = Path::new(to);
    let target = if raw_target.is_dir() {
        let name = source.file_name().ok_or_else(|| {
            VfsError::InvalidInput("cannot determine source filename for move".to_string())
        })?;
        raw_target.join(name)
    } else {
        raw_target.to_path_buf()
    };

    if target == source {
        return Ok(target.to_string_lossy().into_owned());
    }
    if target.exists() || fs::symlink_metadata(&target).is_ok() {
        return Err(VfsError::AlreadyExists(
            target.to_string_lossy().into_owned(),
        ));
    }
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|err| map_fs_error(parent, err))?;
        }
    }
    fs::rename(source, &target).map_err(|err| map_fs_error(&target, err))?;
    Ok(target.to_string_lossy().into_owned())
}

pub fn local_trash(path: &str) -> Result<(), VfsError> {
    let target = Path::new(path);
    if !target.exists() && fs::symlink_metadata(target).is_err() {
        return Err(VfsError::NotFound(format!("path not found: {path}")));
    }
    trash::delete(target)
        .map_err(|err| VfsError::Io(std::io::Error::other(format!("trash failed: {err}"))))
}

pub fn local_remove(path: &str) -> Result<(), VfsError> {
    let target = Path::new(path);
    let meta = fs::symlink_metadata(target).map_err(|err| map_fs_error(target, err))?;
    if meta.is_dir() {
        fs::remove_dir_all(target).map_err(|err| map_fs_error(target, err))?;
    } else {
        fs::remove_file(target).map_err(|err| map_fs_error(target, err))?;
    }
    Ok(())
}

fn validate_single_segment(name: &str) -> Result<(), VfsError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err(VfsError::InvalidInput("invalid entry name".to_string()));
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains('\0') {
        return Err(VfsError::InvalidInput(
            "entry name cannot contain path separators".to_string(),
        ));
    }
    Ok(())
}

fn describe_local_type(kind: EntryKind, path: &Path) -> String {
    match kind {
        EntryKind::Directory => "Folder".to_string(),
        EntryKind::Symlink => "Symlink".to_string(),
        EntryKind::File => path
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| format!("{} File", ext.to_uppercase()))
            .unwrap_or_else(|| "File".to_string()),
    }
}

fn map_fs_error(path: &Path, err: std::io::Error) -> VfsError {
    match err.kind() {
        std::io::ErrorKind::NotFound => VfsError::NotFound(path.to_string_lossy().into_owned()),
        std::io::ErrorKind::PermissionDenied => {
            VfsError::PermissionDenied(path.to_string_lossy().into_owned())
        }
        std::io::ErrorKind::AlreadyExists => {
            VfsError::AlreadyExists(path.to_string_lossy().into_owned())
        }
        _ => VfsError::Io(err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("lemonftp-test-{label}-{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn lists_creates_renames_previews_and_removes_entries() {
        let root = unique_temp_dir("crud");
        let root_str = root.to_string_lossy().into_owned();

        let folder = local_mkdir(&root_str, "beta").expect("mkdir");
        let file_path = root.join("alpha.txt");
        fs::write(&file_path, b"line1\nline2").expect("write file");

        let preview = read_local_preview(&file_path.to_string_lossy(), 4096).expect("preview file");
        assert!(!preview.is_binary);
        assert_eq!(preview.line_count, 2);
        assert_eq!(preview.content.as_deref(), Some("line1\nline2"));

        let written =
            write_local_text(&file_path.to_string_lossy(), "updated\ncontent").expect("write text");
        assert_eq!(written, 15);
        let editable =
            read_local_text(&file_path.to_string_lossy(), 2 * 1024 * 1024).expect("read text");
        assert!(!editable.is_binary);
        assert_eq!(editable.content, "updated\ncontent");

        let listing = list_local_dir(&root_str).expect("list dir");
        assert_eq!(listing.entries.len(), 2);
        assert_eq!(listing.entries[0].name, "beta");

        let renamed = local_rename(&folder, "gamma").expect("rename");
        assert!(Path::new(&renamed).is_dir());

        let moved = local_move(&file_path.to_string_lossy(), &renamed).expect("move into dir");
        assert!(Path::new(&moved).is_file());
        assert!(!file_path.exists());

        local_remove(&renamed).expect("remove dir");
        assert!(!Path::new(&renamed).exists());

        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn rejects_path_traversal_in_entry_names() {
        let root = unique_temp_dir("traversal");
        let root_str = root.to_string_lossy().into_owned();

        assert!(local_mkdir(&root_str, "../escape").is_err());
        assert!(local_mkdir(&root_str, "nested\\dir").is_err());
        assert!(local_mkdir(&root_str, "..").is_err());

        fs::remove_dir_all(&root).expect("cleanup");
    }
}
