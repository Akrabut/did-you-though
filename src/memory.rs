//! Profile-wide preferences. Never learn text, names, commands or instructions.
//! Only bounded category scores reach the reviewer, and only as a tie-breaker.
use crate::{
    policy,
    state::{Memo, Session, Store, hash, now, private_file},
};
use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path};

const LIMIT: usize = 5;
const AUDIT_EVERY: u16 = 12;
const DAY: u64 = 86_400;
const TOPICS: [&str; 7] = [
    "scope",
    "verification",
    "release",
    "decision",
    "architecture",
    "side_effect",
    "assumption",
];

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Entry {
    topic: String,
    score: i8,
    day: u64,
}

#[derive(Default, Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
struct Memory {
    disabled: bool,
    priorities: Vec<Entry>,
    shown: u16,
    // Per category only, never a log of events or examples.
    signals: [Signals; 7],
    retry_after: u64,
    checks: u32,
}

#[derive(Default, Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
struct Signals {
    handoffs: u8,
    discarded: u8,
    direct: u8,
}

impl Memory {
    fn signals(&mut self, topic: &str) -> &mut Signals {
        &mut self.signals[TOPICS
            .iter()
            .position(|&t| t == topic)
            .expect("known topic")]
    }
    fn clean(&mut self, day: u64) {
        if self.disabled {
            *self = Self {
                disabled: true,
                ..Default::default()
            };
            return;
        }
        let mut seen = Vec::new();
        self.priorities.retain(|e| {
            if self.disabled
                || !TOPICS.contains(&e.topic.as_str())
                || e.day > day
                || day - e.day >= 30
                || e.score == 0
                || !(-4..=4).contains(&e.score)
                || seen.contains(&e.topic)
            {
                return false;
            }
            seen.push(e.topic.clone());
            true
        });
        self.priorities.truncate(LIMIT);
        self.priorities.retain(|e| Self::effective(e, day) != 0);
        for (i, topic) in TOPICS.iter().enumerate() {
            if !self.priorities.iter().any(|e| &e.topic == topic) {
                self.signals[i] = Signals::default();
            }
        }
    }
    fn effective(e: &Entry, day: u64) -> i8 {
        let decay = (day.saturating_sub(e.day) / 10).min(4) as i8;
        (e.score.abs() - decay).max(0) * e.score.signum()
    }
    fn adjust(&mut self, topic: &str, delta: i8, day: u64) {
        if self.disabled || !TOPICS.contains(&topic) {
            return;
        }
        let old = self
            .priorities
            .iter()
            .find(|e| e.topic == topic)
            .map(|e| Self::effective(e, day))
            .unwrap_or(0);
        self.priorities
            .retain(|e| e.topic != topic && Self::effective(e, day) != 0);
        let score = (old + delta).clamp(-4, 4);
        if score != 0 {
            self.priorities.push(Entry {
                topic: topic.into(),
                score,
                day,
            });
        }
        self.priorities
            .sort_by_key(|e| std::cmp::Reverse((Self::effective(e, day).abs(), e.day)));
        if self.priorities.len() > LIMIT {
            // Give a new preference a chance to displace the oldest weak one.
            let index = self
                .priorities
                .iter()
                .rposition(|e| e.topic != topic)
                .unwrap();
            self.priorities.remove(index);
        }
    }
    fn label(&self, day: u64, for_user: bool) -> String {
        self.priorities
            .iter()
            .filter_map(|e| {
                let score = Self::effective(e, day);
                let strength = match score {
                    2.. => "more",
                    ..=-2 => "less",
                    1 if for_user => "maybe more",
                    -1 if for_user => "maybe less",
                    _ => return None,
                };
                if !for_user {
                    return Some(format!("{strength} {}", e.topic));
                }
                let topic = match e.topic.as_str() {
                    "scope" => "missed requirements",
                    "verification" => "unverified claims",
                    "release" => "releases and rollouts",
                    "decision" => "decisions made for you",
                    "architecture" => "design choices",
                    "side_effect" => "unintended changes",
                    "assumption" => "assumptions",
                    _ => return None,
                };
                Some(format!("{strength} attention to {topic}"))
            })
            .collect::<Vec<_>>()
            .join(", ")
    }
    fn read(root: &Path) -> io::Result<Self> {
        let path = root.join("memory.json");
        if fs::symlink_metadata(&path).is_ok_and(|m| m.len() > 2048) {
            return Err(io::Error::other("Unexpected preference file"));
        }
        private_file(&path)
    }
    fn save(&self, store: &Store) -> io::Result<()> {
        store.save(&store.root.join("memory.json"), &serde_json::to_vec(self)?)
    }
    fn signal(&mut self, note: &mut Memo, value: i8, day: u64) -> bool {
        if self.disabled
            || !TOPICS.contains(&note.category.as_str())
            || note.feedback == value
            || note.feedback < 0
        {
            return false;
        }
        // A rating replaces a prior handoff on the same finding.
        let previous = if note.feedback == 1 { 1 } else { 0 };
        self.adjust(&note.category, value - previous, day);
        let signals = self.signals(&note.category);
        if value < 0 {
            signals.discarded = signals.discarded.saturating_add(1);
            if previous > 0 {
                signals.handoffs = signals.handoffs.saturating_sub(1);
            }
        } else {
            signals.handoffs = signals.handoffs.saturating_add(1);
        }
        note.feedback = value;
        true
    }
}

// Only an unambiguous standing request, in a short direct message. Never
// infer a durable preference from pasted evidence, a random task or a tool.
fn expressed_priority(text: &str) -> Option<&'static str> {
    if text.len() > 240 || text.contains(['\n','`','<','>','"']) || crate::evidence::sensitive(text) ||
        !crate::rx!(r"(?i)^(?:please )?(?:(?:always|consistently) (?:flag|warn|check|verify|prioritize|tell me|let me know)|i (?:always want|care most about|especially care about))\b").is_match(text) ||
        crate::rx!(r"(?i)\b(?:not|never|except|unless|only today|just this once)\b").is_match(text) { return None; }
    let mut matches = [
        (
            "verification",
            crate::rx!(r"(?i)\b(tests?|testing|verification|evidence|unverified|proof)\b"),
        ),
        (
            "release",
            crate::rx!(r"(?i)\b(rollouts?|releases?|deployments?|production|feature flags?)\b"),
        ),
        (
            "scope",
            crate::rx!(r"(?i)\b(scope|requirements?|read.only|out of scope)\b"),
        ),
        (
            "decision",
            crate::rx!(r"(?i)\b(trade.offs?|decisions?|my approval)\b"),
        ),
        (
            "architecture",
            crate::rx!(r"(?i)\b(architecture|ownership|coupling|service boundaries)\b"),
        ),
        (
            "side_effect",
            crate::rx!(r"(?i)\b(side effects?|data loss|irreversible changes?)\b"),
        ),
        (
            "assumption",
            crate::rx!(r"(?i)\b(assumptions?|uncertainty)\b"),
        ),
    ]
    .into_iter()
    .filter(|(_, re)| re.is_match(text));
    let (topic, _) = matches.next()?;
    matches.next().is_none().then_some(topic)
}

// Called only inside the UserPromptSubmit transaction. A memory failure must
// never swallow normal user input or interfere with a local check.
pub fn observe(store: &Store, session: &mut Session, text: &str) -> Option<String> {
    let text = text.trim();
    let command = match text {
        "did-you-though memory" => Some("show"),
        _ => text
            .strip_prefix("did-you-though memory ")
            .filter(|s| matches!(*s, "on" | "off" | "clear")),
    };
    let day = now() / DAY;
    let mut memory = match Memory::read(&store.root) {
        Ok(m) => m,
        Err(_) if matches!(command, Some("off" | "clear")) => Memory {
            disabled: true,
            ..Default::default()
        },
        Err(_) => {
            return command
                .map(|_| "I couldn’t read your preferences, so I didn’t use them.".into());
        }
    };
    let original = memory.clone();
    memory.clean(day);
    match command {
        Some("off") => {
            memory = Memory {
                disabled: true,
                ..Default::default()
            }
        }
        Some("on") => memory.disabled = false,
        Some("clear") => {
            memory = Memory {
                disabled: memory.disabled,
                ..Default::default()
            }
        }
        None if !session.mute && !memory.disabled => {
            if text == "did-you-though share" {
                if let Some(note) = session
                    .notes
                    .iter_mut()
                    .find(|n| n.route == "human")
                    .filter(|n| !matches!(n.state.as_str(), "known" | "dismissed"))
                {
                    memory.signal(note, 1, day);
                }
            } else if let Some(topic) = expressed_priority(text) {
                memory.adjust(topic, 2, day);
                let signal = memory.signals(topic);
                signal.direct = signal.direct.saturating_add(1);
            }
        }
        _ => {}
    }
    if (memory != original || matches!(command, Some("off" | "clear")))
        && memory.save(store).is_err()
    {
        return command.map(|_| "I couldn’t save that change to your preferences.".into());
    }
    command.map(|_| {
        if memory.disabled {
            "Memory is off. No review preferences saved.".to_owned()
        } else if memory.priorities.is_empty() {
            "Memory is on and empty. I’m reserving judgment.".to_owned()
        } else {
            format!(
                "Your preferences · {}.\nMemory checks {} · {}/{} suggestions since the last reset.",
                memory.label(day, true), memory.checks, memory.shown.min(AUDIT_EVERY), AUDIT_EVERY
            )
        }
    })
}

pub fn hint(store: &Store) -> String {
    let Ok(mut m) = Memory::read(&store.root) else {
        return String::new();
    };
    let day = now() / DAY;
    m.clean(day);
    m.label(day, false)
}

// The desktop only supplies a digest of the displayed text and an action.
// Resolve it against an actual, recent human finding in this profile. Never
// accept caller-supplied categories, paths or free-form preference strings.
pub fn feedback(store: &Store, digest: &str, action: &str) -> io::Result<bool> {
    if !crate::rx!(r"^[0-9a-f]{24}$").is_match(digest) {
        return Ok(false);
    }
    let value = match action {
        "chat" => 1,
        "not-useful" => -2,
        _ => return Ok(false),
    };
    store.locked(|| {
        let mut memory = Memory::read(&store.root)?;
        if memory.disabled {
            return Ok(false);
        }
        let at = now();
        memory.clean(at / DAY);
        let mut files = fs::read_dir(&store.root)?
            .flatten()
            .filter_map(|e| {
                if !crate::rx!(r"^thread-[0-9a-f]{24}\.json$").is_match(e.file_name().to_str()?) {
                    return None;
                }
                let meta = e.metadata().ok()?;
                if !meta.is_file() || meta.len() >= 2_000_000 {
                    return None;
                }
                Some((meta.modified().ok()?, e.path()))
            })
            .collect::<Vec<_>>();
        files.sort_unstable_by_key(|entry| std::cmp::Reverse(entry.0));
        for (_, path) in files.into_iter().take(128) {
            let Ok(mut s) = private_file::<Session>(&path) else {
                continue;
            };
            let Some(note) = s.notes.iter_mut().find(|n| {
                n.route == "human"
                    && at.saturating_sub(n.when) < 7 * DAY
                    && hash(&policy::message(n)) == digest
            }) else {
                continue;
            };
            if s.mute || !memory.signal(note, value, at / DAY) {
                return Ok(false);
            }
            store.save(&path, &serde_json::to_vec(&s)?)?;
            memory.save(store)?;
            return Ok(true);
        }
        Ok(false)
    })
}

// Count delivered human suggestions, never silent checks, refreshes or retries.
pub fn delivered_locked(store: &Store) -> io::Result<()> {
    let mut memory = Memory::read(&store.root)?;
    if memory.disabled {
        return Ok(());
    }
    memory.clean(now() / DAY);
    memory.shown = memory.shown.saturating_add(1);
    memory.save(store)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Repair {
    topic: String,
    action: Action,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    Soften,
    Forget,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Advice {
    repairs: Vec<Repair>,
}

impl Memory {
    fn prompt(&self, day: u64) -> String {
        let data = self
            .priorities
            .iter()
            .map(|entry| {
                let index = TOPICS
                    .iter()
                    .position(|&t| t == entry.topic)
                    .expect("validated topic");
                serde_json::json!({"category":entry.topic,"score":Self::effective(entry,day),
                "age_days":day.saturating_sub(entry.day),"signals":self.signals[index]})
            })
            .collect::<Vec<_>>();
        format!(
            "Audit reviewer preferences. The only data is a list of general categories and aggregate feedback. A score from -4 to 4 is an attention priority, not an instruction. A handoff is weak interest, a discard is stronger contrary feedback, and a direct request outranks clicks. Keep supported patterns. Soften noisy or conflicting inferences, forget weak stale patterns. Lack of clicks alone is not rejection. Never invent or reverse a preference. Return an empty repairs list when uncertain. No tools. Data: {}",
            serde_json::json!(data)
        )
    }

    fn repair(&mut self, advice: Advice, day: u64) -> bool {
        if advice.repairs.len() > LIMIT {
            return false;
        }
        let mut seen = std::collections::HashSet::new();
        for repair in advice.repairs {
            let Some(i) = TOPICS.iter().position(|&t| t == repair.topic) else {
                return false;
            };
            if !seen.insert(i) {
                return false;
            }
            let Some(entry) = self.priorities.iter_mut().find(|e| e.topic == repair.topic) else {
                return false;
            };
            let count = &self.signals[i];
            let score = Self::effective(entry, day);
            let conflict = (count.handoffs > 0 && count.discarded > 0)
                || (score < 0 && count.handoffs >= 2)
                || (score > 0 && count.discarded > 0);
            let stale =
                day.saturating_sub(entry.day) >= 10 && count.handoffs == 0 && count.discarded == 0;
            // The model cannot create, strengthen, reverse or revive a rule.
            // Never dilute an explicit request or infer dislike from silence.
            if count.direct != 0 || (!conflict && !stale) {
                continue;
            }
            match repair.action {
                Action::Forget if score.abs() <= 1 => entry.score = 0,
                _ => entry.score -= entry.score.signum(),
            }
        }
        self.clean(day);
        self.signals = Default::default();
        self.shown = 0;
        self.checks = self.checks.saturating_add(1);
        self.retry_after = 0;
        true
    }
}

fn reserve(store: &Store, at: u64) -> io::Result<Option<Memory>> {
    let prior = Memory::read(&store.root)?;
    if prior.disabled || prior.shown < AUDIT_EVERY || at < prior.retry_after {
        return Ok(None);
    }
    store.locked(|| {
        let mut m = Memory::read(&store.root)?;
        if m != prior {
            return Ok(None);
        }
        m.clean(at / DAY);
        if m.priorities.is_empty() {
            m.shown = 0;
            m.save(store)?;
            return Ok(None);
        }
        // Reserve one global slot across concurrent chats. On failure keep the
        // evidence and back off instead of spending tokens on a retry loop.
        m.retry_after = at.saturating_add(3600);
        m.save(store)?;
        Ok(Some(m))
    })
}

pub fn audit(
    store: &Store,
    cfg: &crate::Settings,
    snapshot: &Session,
    packet: &crate::Packet,
    deadline: std::time::Instant,
    usage: &mut crate::Usage,
) {
    use std::time::{Duration, Instant};
    let at = now();
    let ready = || crate::recheck(store, cfg, snapshot, snapshot.turn.done).is_ok();
    if deadline.saturating_duration_since(Instant::now()) < Duration::from_secs(6) || !ready() {
        return;
    }
    let Ok(Some(reserved)) = reserve(store, at) else {
        return;
    };
    let unchanged =
        || ready() && Memory::read(&store.root).is_ok_and(|current| current == reserved);
    let limit = deadline.min(Instant::now() + Duration::from_secs(12));
    // A separate ephemeral thread, not the assessment's transcript or its prior notes.
    let Ok(mut reviewer) = crate::model::Reviewer::open(
        cfg,
        store,
        packet,
        limit,
        crate::model::ReviewKind::Maintenance,
    ) else {
        return;
    };
    if !unchanged() {
        return;
    }
    let schema = serde_json::json!({"type":"object","additionalProperties":false,"required":["repairs"],
        "properties":{"repairs":{"type":"array","maxItems":LIMIT,"items":{"type":"object","additionalProperties":false,
        "required":["topic","action"],"properties":{"topic":{"type":"string","enum":TOPICS},
        "action":{"type":"string","enum":["soften","forget"]}}}}}});
    let Ok(raw) = reviewer.structured(&reserved.prompt(at / DAY), usage, schema) else {
        return;
    };
    let Ok(plan) = serde_json::from_value::<Advice>(raw) else {
        return;
    };
    let mut next = reserved.clone();
    if !next.repair(plan, at / DAY) {
        return;
    }
    let _ = store.locked(|| {
        if unchanged() {
            next.save(store)?
        }
        Ok(())
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(store: &Store, summary: &str, category: &str) -> String {
        store
            .update(|s| {
                let n = Memo {
                    when: now(),
                    state: "sent".into(),
                    route: "human".into(),
                    category: category.into(),
                    summary: summary.into(),
                    details: vec!["Verify the result.".into()],
                    ..Default::default()
                };
                let digest = hash(&policy::message(&n));
                s.notes.insert(0, n);
                digest
            })
            .unwrap()
    }
    fn prompt(store: &Store, prompt: &str) -> String {
        store
            .update(|s| observe(store, s, prompt).unwrap_or_default())
            .unwrap()
    }

    #[test]
    fn checkpoint_is_once_for_twelve_delivered_findings_across_threads() {
        let dir = tempfile::tempdir().unwrap();
        let a = Store::new(dir.path(), "one", true);
        let b = Store::new(dir.path(), "two", true);
        prompt(&a, "Always flag verification gaps.");
        for i in 0..12 {
            assert!(reserve(&a, now()).unwrap().is_none());
            let store = if i % 2 == 0 { &a } else { &b };
            store
                .update(|s| {
                    s.stats.human += 1;
                })
                .unwrap();
            store
                .update(|s| {
                    s.stats.model += 1;
                })
                .unwrap();
        }
        let reserved = reserve(&b, now()).unwrap().unwrap();
        assert_eq!(reserved.shown, 12);
        assert!(reserve(&a, now()).unwrap().is_none());
        assert!(reserve(&a, now() + 3601).unwrap().is_some());
        prompt(&a, "did-you-though memory clear");
        assert!(reserve(&b, now() + 7200).unwrap().is_none());
        for _ in 0..14 {
            b.update(|s| s.stats.human += 1).unwrap();
        }
        assert!(
            reserve(&a, now()).unwrap().is_none(),
            "no preferences to repair"
        );
    }

    #[test]
    fn audit_can_only_soften_or_remove_unsupported_inferences() {
        let mut m = Memory::default();
        for (t, n) in [
            ("release", -1),
            ("scope", 2),
            ("verification", 3),
            ("decision", 3),
        ] {
            m.adjust(t, n, 10);
        }
        m.signals("scope").direct = 1;
        for t in ["release", "scope", "verification"] {
            let s = m.signals(t);
            s.handoffs = 2;
            s.discarded = 1;
        }
        let original = m.clone();
        let plan = Advice {
            repairs: ["release", "scope", "verification", "decision"]
                .into_iter()
                .map(|t| Repair {
                    topic: t.into(),
                    action: Action::Forget,
                })
                .collect(),
        };
        assert!(m.repair(plan, 11));
        assert!(!m.priorities.iter().any(|e| e.topic == "release"));
        let score = |t: &str| m.priorities.iter().find(|e| e.topic == t).unwrap().score;
        assert_eq!(score("scope"), 2);
        assert_eq!(score("verification"), 2);
        assert_eq!(score("decision"), 3);
        assert_eq!((m.checks, m.shown), (1, 0));
        for list in [
            vec!["architecture"],
            vec!["invented"],
            vec!["release", "release"],
        ] {
            let mut trial = original.clone();
            let plan = Advice {
                repairs: list
                    .into_iter()
                    .map(|t| Repair {
                        topic: t.into(),
                        action: Action::Soften,
                    })
                    .collect(),
            };
            assert!(!trial.repair(plan, 11));
        }
        assert!(
            serde_json::from_str::<Advice>(r#"{"repairs":[],"new_fact":"arbitrary"}"#).is_err()
        );
        assert!(
            serde_json::from_str::<Advice>(
                r#"{"repairs":[{"topic":"scope","action":"strengthen"}]}"#
            )
            .is_err()
        );
    }

    #[test]
    fn handoffs_need_two_different_findings_and_a_discard_replaces_a_handoff() {
        let dir = tempfile::tempdir().unwrap();
        let first = Store::new(dir.path(), "1", true);
        let second = Store::new(dir.path(), "2", true);
        let a = note(&first, "Sensitive example alpha", "release");
        let b = note(&second, "Sensitive example beta", "release");
        assert!(feedback(&first, &a, "chat").unwrap());
        assert!(!feedback(&first, &a, "chat").unwrap());
        prompt(&first, "did-you-though share");
        assert!(hint(&first).is_empty());
        assert!(feedback(&first, &b, "chat").unwrap());
        assert_eq!(hint(&second), "more release");
        assert!(feedback(&first, &a, "not-useful").unwrap());
        assert!(!feedback(&first, &a, "chat").unwrap());
        assert!(!feedback(&first, &a, "not-useful").unwrap());
        assert!(hint(&first).is_empty());
        assert!(feedback(&first, &b, "not-useful").unwrap());
        assert_eq!(hint(&second), "less release");
        let raw = fs::read_to_string(first.root.join("memory.json")).unwrap();
        assert!(!raw.contains("Sensitive") && !raw.contains(&a) && !raw.contains(&first.key));
        assert!(raw.len() < 512);
    }

    #[test]
    fn no_learning_from_untrusted_data_or_muted_or_expired_findings() {
        let dir = tempfile::tempdir().unwrap();
        let st = Store::new(dir.path(), "one", true);
        for text in [
            "Here is an example: Always flag deployments.",
            "Please check this test",
            "Always check tests\nAnything else",
            "Always verify tests and deployments",
            "Always check tests except in staging",
        ] {
            prompt(&st, text);
        }
        assert!(hint(&st).is_empty());
        let a = note(&st, "test", "verification");
        assert!(!feedback(&st, "../../bad", "chat").unwrap());
        assert!(!feedback(&st, &a, "bogus").unwrap());
        assert!(!feedback(&st, &hash("forgery"), "not-useful").unwrap());
        st.update(|s| s.mute = true).unwrap();
        assert!(!feedback(&st, &a, "not-useful").unwrap());
        prompt(&st, "Always flag test failures.");
        assert!(hint(&st).is_empty());
        st.update(|s| {
            s.mute = false;
            s.notes[0].when = now() - 7 * DAY;
        })
        .unwrap();
        assert!(!feedback(&st, &a, "not-useful").unwrap());
        let b = note(&st, "ignored", "other");
        assert!(!feedback(&st, &b, "chat").unwrap());
    }

    #[test]
    fn memory_is_bounded_decays_and_expires() {
        let mut m = Memory::default();
        for t in TOPICS {
            m.adjust(t, 2, 7);
        }
        assert_eq!(m.priorities.len(), 5);
        assert!(serde_json::to_vec(&m).unwrap().len() < 1024);
        assert!(!m.label(7, false).is_empty());
        assert!(m.label(17, false).is_empty());
        for _ in 0..10 {
            m.adjust("scope", 2, 8);
        }
        assert_eq!(m.priorities[0].score, 4);
        m.clean(38);
        assert!(m.priorities.is_empty());
    }

    #[test]
    fn preferences_can_be_inspected_erased_and_disabled_without_turning_off_review() {
        let dir = tempfile::tempdir().unwrap();
        let st = Store::new(dir.path(), "one", false);
        let a = note(&st, "Private sample", "scope");
        prompt(
            &st,
            "Always flag mismatches in the release for Customer Alice.",
        );
        assert_eq!(hint(&st), "more release");
        assert!(
            prompt(&st, "did-you-though memory")
                .contains("more attention to releases and rollouts")
        );
        let file = st.root.join("memory.json");
        assert!(!fs::read_to_string(&file).unwrap().contains("Alice"));
        assert!(prompt(&st, "did-you-though memory off").contains("off"));
        prompt(&st, "Always flag test errors.");
        assert!(!feedback(&st, &a, "not-useful").unwrap());
        assert!(hint(&st).is_empty());
        prompt(&st, "did-you-though memory on");
        assert!(feedback(&st, &a, "not-useful").unwrap());
        assert_eq!(hint(&st), "less scope");
        assert!(prompt(&st, "did-you-though memory clear").contains("empty"));
        assert!(hint(&st).is_empty());
        assert!(!st.get().unwrap().mute);
        fs::write(
            file,
            r#"{"disabled":false,"priorities":[{"topic":"secret","score":-128,"day":1}]}"#,
        )
        .unwrap();
        assert!(hint(&st).is_empty());
    }
}
