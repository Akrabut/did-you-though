// A single short, local transaction coordinates parallel hooks. Never hold it across inference.
#[cfg(windows)]
pub(crate) use crate::windows::trusted;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
#[cfg(windows)]
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(unix)]
pub(crate) fn trusted(_path: &Path, m: &fs::Metadata) -> bool {
    m.uid() == unsafe { libc::geteuid() } && m.mode() & 0o022 == 0
}

pub(crate) fn ensure_dir(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    builder.recursive(true).create(path)?;
    let m = fs::symlink_metadata(path)?;
    if !m.is_dir() || !trusted(path, &m) {
        return Err(io::Error::other("Untrusted state directory"));
    }
    Ok(())
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn hash(input: &str) -> String {
    format!("{:x}", Sha256::digest(input.as_bytes()))[..24].to_string()
}

#[derive(Default, Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Memo {
    pub id: String,
    pub when: u64,
    pub turn: String,
    pub route: String,
    pub category: String,
    pub topic: String,
    pub object: String,
    pub summary: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub details: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    pub proof: Vec<String>,
    pub state: String,
    pub urgent: bool,
    #[serde(skip_serializing_if = "is_zero")]
    pub feedback: i8,
}

fn is_zero(value: &i8) -> bool {
    *value == 0
}

#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Stats {
    pub observed: u64,
    #[serde(flatten)]
    pub usage: crate::usage::Usage,
    pub checked: u64,
    pub suppressed: u64,
    pub stale: u64,
    pub failures: u64,
    pub timeouts: u64,
    pub human: u64,
    pub model: u64,
    pub forwarded: u64,
    pub dismissed: u64,
    pub last_model: String,
    pub last_outcome: String,
}

#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Turn {
    pub key: String,
    pub goal: String,
    pub done: bool,
    pub read_only: bool,
    pub read_only_warned: bool,
    // New keys keep earlier single-result thread records readable on upgrade.
    pub test_failures: Vec<(String, String)>,
    pub unmerged_prs: Vec<(u64, String)>,
    pub pr_directory: String,
    pub steps: usize,
    pub changes: usize,
    pub reads: Vec<(String, String)>,
    pub revisions: usize,
    pub last_check: usize,
    pub last_change: usize,
    pub checked_at: u64,
    pub last_model_note: usize,
    pub human_notes: usize,
    pub model_notes: usize,
    pub seen: Vec<String>,
    pub lease: String,
    pub lease_until: u64,
}

#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Session {
    pub turn: Turn,
    pub notes: Vec<Memo>,
    pub stats: Stats,
    pub mute: bool,
    pub last_human: u64,
    pub dismissals: u32,
    pub retry_at: u64,
    pub touched: u64,
}

#[derive(Default, Deserialize, Clone, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub local_only: bool,
    pub codex: Option<PathBuf>,
    pub review_provider: Option<String>,
    pub review_base_url: Option<String>,
    pub skip_final_review: bool,
    pub skip_background_review: bool,
}

impl Settings {
    pub fn direct_openai(&self) -> bool {
        self.review_provider.as_deref() == Some("openai")
            && self
                .review_base_url
                .as_deref()
                .is_none_or(|url| url.trim_end_matches('/') == "https://api.openai.com/v1")
    }

    pub fn enabled(&self, finish: bool) -> bool {
        !self.local_only
            && self.review_provider.is_some()
            && !(if finish {
                self.skip_final_review
            } else {
                self.skip_background_review
            })
    }
}

#[derive(Clone)]
pub struct Store {
    pub root: PathBuf,
    pub key: String,
    force_local: bool,
}

pub(super) fn private_file<T: serde::de::DeserializeOwned + Default>(path: &Path) -> io::Result<T> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(T::default()),
        Ok(m) if m.is_file() && m.len() < 2_000_000 && trusted(path, &m) => {
            Ok(serde_json::from_slice(&fs::read(path)?)?)
        }
        _ => Err(io::Error::other("Invalid local file")),
    }
}

impl Store {
    pub fn new(home: &Path, session: &str, force_local: bool) -> Self {
        Self {
            root: home.join("did-you-though"),
            key: hash(session),
            force_local,
        }
    }
    pub fn settings(&self) -> Settings {
        let path = self.root.join("config.json");
        let mut cfg: Settings = private_file(&path).unwrap_or_else(|_| Settings {
            local_only: true,
            ..Default::default()
        });
        if cfg.review_provider.as_deref().is_none_or(str::is_empty) || self.force_local {
            cfg.local_only = true;
        }
        cfg
    }
    pub fn path(&self) -> PathBuf {
        self.root.join(format!("thread-{}.json", self.key))
    }
    pub fn get(&self) -> io::Result<Session> {
        private_file(&self.path())
    }
    pub fn ensure_dir(&self) -> io::Result<()> {
        ensure_dir(&self.root)
    }
    pub fn locked<T>(&self, work: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
        self.ensure_dir()?;
        let mut options = OpenOptions::new();
        options.create(true).write(true).truncate(false);
        #[cfg(unix)]
        options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        #[cfg(windows)]
        options.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
        let path = self.root.join("state.lock");
        let lock = options.open(&path)?;
        #[cfg(windows)]
        if !trusted(&path, &lock.metadata()?) {
            return Err(io::Error::other("Untrusted state lock"));
        }
        let start = Instant::now();
        while lock.try_lock().is_err() {
            if start.elapsed() > Duration::from_millis(400) {
                return Err(io::ErrorKind::TimedOut.into());
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        let result = work();
        drop(lock);
        result
    }
    pub fn update<T>(&self, f: impl FnOnce(&mut Session) -> T) -> io::Result<T> {
        self.locked(|| {
            let mut s = self.get()?;
            s.notes.retain(|n| n.when.saturating_add(7 * 86400) > now());
            let previous_human = s.stats.human;
            let result = f(&mut s);
            s.touched = now();
            s.notes.truncate(16);
            self.save(&self.path(), &serde_json::to_vec(&s)?)?;
            if s.stats.human > previous_human {
                let _ = crate::memory::delivered_locked(self);
            }
            Ok(result)
        })
    }
    pub(super) fn save(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        let mut file = tempfile::NamedTempFile::new_in(&self.root)?;
        file.write_all(bytes)?;
        file.persist(path).map_err(|e| e.error)?;
        Ok(())
    }
    // Invoked from the prompt transaction under the shared state lock.
    pub fn prune_locked(&self) {
        let Ok(entries) = fs::read_dir(&self.root) else {
            return;
        };
        for e in entries.flatten() {
            let name = e.file_name();
            let Some(key) = name
                .to_str()
                .and_then(|s| s.strip_prefix("thread-"))
                .and_then(|s| s.strip_suffix(".json"))
            else {
                continue;
            };
            if key.len() != 24 || !key.bytes().all(|b| b.is_ascii_hexdigit()) || key == self.key {
                continue;
            }
            if e.metadata()
                .and_then(|m| m.modified())
                .is_ok_and(|t| t.elapsed().unwrap_or_default().as_secs() > 7 * 86400)
            {
                let path = e.path();
                if let Ok(s) = private_file::<Session>(&path) {
                    if s.mute {
                        let _ = self.save(&path, br#"{"mute":true}"#);
                    } else {
                        let _ = fs::remove_file(path);
                    }
                }
            }
        }
    }
}
