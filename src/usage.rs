//! Count only turns from the ephemeral reviewer. Price each report separately,
//! before aggregating across models, sessions or changes of rate.
use crate::state::{Store, private_file};
use serde::{Deserialize, Serialize};
use std::io;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct Usage {
    pub launches: u64,
    pub usage_reports: u64,
    pub input_tokens: u64,
    pub cached_tokens: u64,
    pub output_tokens: u64,
    pub priced_reports: u64,
    pub historical_estimates: u64,
    pub estimated_nano_usd: u64,
}

// Standard inference prices as of 2026-12-31, in nanodollars per token.
// https://developers.openai.com/api/docs/pricing/ and individual model pages.
// (input, cached input, output, tiered context). Unknown rates stay unknown.
fn rates(model: &str, input: u64) -> Option<(u64, u64, u64)> {
    let id = crate::rx!(r"-20\d\d-\d\d-\d\d$").replace(model, "");
    let (normal, cached, output, tiered) = match id.as_ref() {
        "gpt-6.3-astra" | "gpt-6.2-astra" => (8000, 400, 40000, true),
        "gpt-6-astra" => (10000, 1000, 50000, true),
        "gpt-6-sol" => (2000, 200, 10000, true),
        "gpt-6.2-sol" => (2000, 100, 10000, true),
        "gpt-6.1-terra" => (1000, 50, 5000, true),
        "gpt-6-luna" => (100, 10, 500, true),
        "gpt-5.5" => (5000, 500, 30000, true),
        "gpt-5.4" => (2500, 250, 15000, true),
        "gpt-5.4-mini" => (750, 75, 4500, false),
        "gpt-5.3-codex" | "gpt-5.2-codex" => (1750, 175, 14000, false),
        _ => return None,
    };
    Some(if tiered && input > 272_000 {
        (normal * 2, cached * 2, output * 3 / 2)
    } else {
        (normal, cached, output)
    })
}

impl Usage {
    pub fn record(&mut self, model: Option<&str>, report: &serde_json::Value) {
        let (Some(input), Some(output)) = (
            report["inputTokens"].as_u64(),
            report["outputTokens"].as_u64(),
        ) else {
            return;
        };
        let cached = report["cachedInputTokens"].as_u64().unwrap_or(0);
        if cached > input {
            return;
        }
        let estimate = model
            .and_then(|m| rates(m, input))
            .and_then(|(uncached, hit, out)| {
                (input - cached)
                    .checked_mul(uncached)?
                    .checked_add(cached.checked_mul(hit)?)?
                    .checked_add(output.checked_mul(out)?)
            });
        self.add(&Self {
            launches: 0,
            historical_estimates: 0,
            usage_reports: 1,
            input_tokens: input,
            cached_tokens: cached,
            output_tokens: output,
            priced_reports: u64::from(estimate.is_some()),
            estimated_nano_usd: estimate.unwrap_or_default(),
        });
    }

    pub fn add(&mut self, more: &Self) {
        self.launches = self.launches.saturating_add(more.launches);
        self.usage_reports = self.usage_reports.saturating_add(more.usage_reports);
        self.input_tokens = self.input_tokens.saturating_add(more.input_tokens);
        self.cached_tokens = self.cached_tokens.saturating_add(more.cached_tokens);
        self.output_tokens = self.output_tokens.saturating_add(more.output_tokens);
        self.priced_reports = self.priced_reports.saturating_add(more.priced_reports);
        self.historical_estimates = self
            .historical_estimates
            .saturating_add(more.historical_estimates);
        self.estimated_nano_usd = self
            .estimated_nano_usd
            .saturating_add(more.estimated_nano_usd);
    }

    pub fn tokens(&self) -> u64 {
        self.input_tokens.saturating_add(self.output_tokens)
    }

    fn price(&self) -> String {
        match self.estimated_nano_usd {
            0 => "$0.00".into(),
            1..100_000 => "<$0.0001".into(),
            n => format!("${:.4}", n as f64 / 1_000_000_000.0),
        }
    }

    pub fn summary(&self) -> String {
        if self.launches == 0 {
            return "Reviewer · 0 tokens · Est. API $0.00".into();
        }
        let mut parts = vec!["Reviewer".to_owned()];
        if self.usage_reports == 0 {
            parts.push("Usage unavailable".to_owned());
        } else {
            parts.push(format!(
                "{} tokens ({} in, {} cached, {} out)",
                self.tokens(),
                self.input_tokens,
                self.cached_tokens,
                self.output_tokens
            ));
        }
        if self.usage_reports < self.launches {
            parts.push(format!(
                "{}/{} requests reported",
                self.usage_reports, self.launches
            ));
        }
        if self.priced_reports == 0 {
            parts.push("API estimate unavailable".into());
        } else {
            let mut api = format!("Est. API {}", self.price());
            if self.priced_reports < self.launches {
                api.push_str(&format!(
                    " for {}/{} requests",
                    self.priced_reports, self.launches
                ));
            }
            parts.push(api);
            if self.historical_estimates > 0 {
                parts.push("Earlier estimates use the last reported model per chat.".into());
            }
            parts.push("Your plan may include this at no extra cost.".into());
        }
        parts.join(" · ")
    }
}

impl Store {
    // Explicit, one-time import before the first metered review. Never reprice
    // a modern record or infer a long-context tier from an ambiguous sum.
    pub fn import_usage(&self) -> io::Result<Usage> {
        self.locked(|| {
            let dest=self.root.join("usage.json");
            if dest.try_exists()? {return Err(io::Error::other("A usage total already exists."))}
            let mut all=Usage::default();
            let settings=self.settings();
            let direct=settings.direct_openai();
            for entry in std::fs::read_dir(&self.root)?.flatten() {
                if !crate::rx!(r"^thread-[0-9a-f]{24}\.json$").is_match(&entry.file_name().to_string_lossy()) {continue;}
                let Ok(item)=private_file::<serde_json::Value>(&entry.path()) else {continue};
                let Ok(mut u)=serde_json::from_value::<Usage>(item["stats"].clone()) else {continue};
                if direct && item["stats"].get("priced_reports").is_none() && u.usage_reports>0 &&
                    u.usage_reports<=u.launches && (u.input_tokens<=272_000 || u.usage_reports==1) {
                    let mut priced=Usage::default();
                    priced.record(item["stats"]["last_model"].as_str(),&serde_json::json!({
                        "inputTokens":u.input_tokens,"cachedInputTokens":u.cached_tokens,"outputTokens":u.output_tokens
                    }));
                    if priced.priced_reports==1 {
                        u.estimated_nano_usd=priced.estimated_nano_usd;
                        u.priced_reports=u.usage_reports;
                        u.historical_estimates=u.usage_reports;
                    }
                }
                all.add(&u);
            }
            self.save(&dest,&serde_json::to_vec(&all)?)?;
            Ok(all)
        })
    }

    // One aggregate, updated under the same lock as the thread counters. No
    // model names, text, event history or thread identifiers enter this file.
    pub fn usage(&self) -> io::Result<Usage> {
        private_file(&self.root.join("usage.json"))
    }
    pub fn add_usage_locked(&self, delta: &Usage) -> io::Result<()> {
        if delta.launches == 0 {
            return Ok(());
        }
        let mut total = self.usage()?;
        total.add(delta);
        self.save(&self.root.join("usage.json"), &serde_json::to_vec(&total)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn history_import_runs_once_and_marks_incomplete_prices() {
        let tmp = tempfile::tempdir().unwrap();
        let a = Store::new(tmp.path(), "one", false);
        let b = Store::new(tmp.path(), "two", false);
        a.ensure_dir().unwrap();
        a.save(
            &a.root.join("config.json"),
            br#"{"review_provider":"openai"}"#,
        )
        .unwrap();
        a.save(&a.path(),br#"{"stats":{"last_model":"gpt-6-astra","launches":2,"usage_reports":2,"input_tokens":1000,"cached_tokens":100,"output_tokens":40}}"#).unwrap();
        b.save(
            &b.path(),
            br#"{"stats":{"launches":1,"usage_reports":1,"input_tokens":100,"output_tokens":10}}"#,
        )
        .unwrap();
        let total = a.import_usage().unwrap();
        assert_eq!(total.tokens(), 1150);
        assert_eq!(total.estimated_nano_usd, 11_100_000);
        assert_eq!(total.historical_estimates, 2);
        assert!(total.summary().contains("2/3 requests"));
        assert!(a.import_usage().is_err());
        assert_eq!(a.usage().unwrap(), total);
        assert_eq!(a.get().unwrap().stats.usage.tokens(), 1040);
    }

    #[test]
    fn prices_each_request_at_its_own_rate_without_double_counting_cache_or_reasoning() {
        let mut u = Usage {
            launches: 2,
            ..Default::default()
        };
        u.record(Some("gpt-6.3-astra"), &json!({"inputTokens":1000,"cachedInputTokens":600,"outputTokens":100,"reasoningOutputTokens":70}));
        assert_eq!(u.estimated_nano_usd, 7_440_000);
        u.record(
            Some("gpt-5.4-mini-2026-03-17"),
            &json!({"inputTokens":1000,"cachedInputTokens":200,"outputTokens":50}),
        );
        assert_eq!(u.estimated_nano_usd, 8_280_000);
        assert_eq!(u.tokens(), 2150);
        assert_eq!(u.cached_tokens, 800);
        assert!(u.summary().contains("Est. API $0.0083"));
        assert!(u.summary().contains("at no extra cost"));
        assert_eq!(rates("gpt-6.2-sol", 272000), Some((2000, 100, 10000)));
        assert_eq!(rates("gpt-6.2-sol", 272001), Some((4000, 200, 15000)));
        assert_eq!(rates("unrecognized", 20), None);
    }

    #[test]
    fn distinguishes_missing_reports_and_unknown_models_from_zero() {
        let mut u = Usage::default();
        assert!(u.summary().contains("$0.00"));
        u.launches = 3;
        u.record(
            Some("gpt-5.5"),
            &json!({"inputTokens":2,"cachedInputTokens":3,"outputTokens":1}),
        );
        assert!(u.summary().contains("Usage unavailable"));
        u.record(None, &json!({"inputTokens":100,"outputTokens":2}));
        assert!(u.summary().contains("API estimate unavailable"));
        assert!(!u.summary().contains('$'));
        u.record(
            Some("gpt-6-luna"),
            &json!({"inputTokens":25,"outputTokens":3}),
        );
        assert!(u.summary().contains("2/3 requests reported"));
        assert!(u.summary().contains("<$0.0001 for 1/3 requests"));
    }
}
