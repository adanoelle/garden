//! The archive seen along time.
//!
//! A block has three clocks: when it was added to Garden, when it was put
//! into a channel, and when the thing itself was made. The timeline counts
//! blocks by period on one of them. Periods are worked out when asked for;
//! nothing about them is stored.

use chrono::{DateTime, Datelike, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::BlockId;

/// Which of a block's dates the timeline runs along.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum TimeClock {
    /// When the block was added to Garden. Periods are months.
    Added,
    /// When the block was put into a channel. Needs a channel. Periods are
    /// months.
    Connected,
    /// When the thing itself was made, read from the block's original date.
    /// Periods are years; blocks without a readable year are left out.
    Made,
}

/// One period of the timeline and how many blocks fall in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimeBucket {
    /// The year.
    pub year: i32,
    /// The month, 1 to 12. None when the clock counts whole years.
    pub month: Option<u32>,
    /// How many blocks fall in the period.
    pub count: usize,
}

/// A block's dates and nothing else: what the timeline needs to place it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockStamp {
    /// The block.
    pub id: BlockId,
    /// When the block was added to Garden.
    pub created_at: DateTime<Utc>,
    /// When the block was put into the channel asked about, if one was.
    pub connected_at: Option<DateTime<Utc>>,
    /// When the thing was made, as written.
    pub original_date: Option<String>,
}

impl BlockStamp {
    /// The period this block falls in on the given clock, as (year, month),
    /// in the given time zone. None if the block has no place on that clock.
    pub fn period<Tz: TimeZone>(&self, clock: TimeClock, tz: &Tz) -> Option<(i32, Option<u32>)> {
        match clock {
            TimeClock::Added => {
                let local = self.created_at.with_timezone(tz);
                Some((local.year(), Some(local.month())))
            }
            TimeClock::Connected => {
                let local = self.connected_at?.with_timezone(tz);
                Some((local.year(), Some(local.month())))
            }
            TimeClock::Made => Some((year_in(self.original_date.as_deref()?)?, None)),
        }
    }
}

/// The year in a date as someone wrote it: the first run of exactly four
/// digits ("1905", "c. 1890", "1905-06-12", "June 1921", "1890s").
///
/// Anything else has no year the timeline can place: "15th century",
/// "undated", a two-digit year.
pub fn year_in(text: &str) -> Option<i32> {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if i - start == 4 {
                return text[start..i].parse().ok();
            }
        } else {
            i += 1;
        }
    }
    None
}

/// Count stamps by period on a clock, earliest period first.
pub fn count_periods<Tz: TimeZone>(
    stamps: &[BlockStamp],
    clock: TimeClock,
    tz: &Tz,
) -> Vec<TimeBucket> {
    let mut counts = std::collections::BTreeMap::new();
    for stamp in stamps {
        if let Some(period) = stamp.period(clock, tz) {
            *counts.entry(period).or_insert(0usize) += 1;
        }
    }
    counts
        .into_iter()
        .map(|((year, month), count)| TimeBucket { year, month, count })
        .collect()
}

/// The blocks that fall in one period on a clock, in the order they came:
/// by the clock's own date, and for the year something was made, by the
/// date as written and then by when it was added.
pub fn blocks_in_period<Tz: TimeZone>(
    stamps: &[BlockStamp],
    clock: TimeClock,
    year: i32,
    month: Option<u32>,
    tz: &Tz,
) -> Vec<BlockId> {
    let mut hits: Vec<&BlockStamp> = stamps
        .iter()
        .filter(|s| s.period(clock, tz) == Some((year, month)))
        .collect();
    match clock {
        TimeClock::Added => hits.sort_by_key(|s| s.created_at),
        TimeClock::Connected => hits.sort_by_key(|s| s.connected_at),
        TimeClock::Made => hits.sort_by(|a, b| {
            (&a.original_date, a.created_at).cmp(&(&b.original_date, b.created_at))
        }),
    }
    hits.into_iter().map(|s| s.id.clone()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;

    fn stamp(created: &str, connected: Option<&str>, made: Option<&str>) -> BlockStamp {
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        BlockStamp {
            id: BlockId::new(),
            created_at: at(created),
            connected_at: connected.map(at),
            original_date: made.map(str::to_string),
        }
    }

    #[test]
    fn year_in_reads_the_first_four_digit_run() {
        assert_eq!(year_in("1905"), Some(1905));
        assert_eq!(year_in("c. 1890"), Some(1890));
        assert_eq!(year_in("1905-06-12"), Some(1905));
        assert_eq!(year_in("12 June 1921"), Some(1921));
        assert_eq!(year_in("1890s"), Some(1890));
        assert_eq!(year_in("1921/22"), Some(1921));
    }

    #[test]
    fn year_in_leaves_out_what_it_cannot_place() {
        assert_eq!(year_in("15th century"), None);
        assert_eq!(year_in("undated"), None);
        assert_eq!(year_in("'05"), None);
        assert_eq!(year_in("19051"), None);
        assert_eq!(year_in(""), None);
    }

    #[test]
    fn a_month_is_the_month_where_the_archive_is_kept() {
        // Half past midnight UTC on the first of December is still
        // November five hours to the west.
        let s = stamp("2026-12-01T00:30:00+00:00", None, None);
        let utc = FixedOffset::east_opt(0).unwrap();
        let west = FixedOffset::west_opt(5 * 3600).unwrap();
        assert_eq!(s.period(TimeClock::Added, &utc), Some((2026, Some(12))));
        assert_eq!(s.period(TimeClock::Added, &west), Some((2026, Some(11))));
    }

    #[test]
    fn each_clock_places_a_block_by_its_own_date() {
        let utc = FixedOffset::east_opt(0).unwrap();
        let s = stamp(
            "2026-11-20T12:00:00+00:00",
            Some("2026-12-03T12:00:00+00:00"),
            Some("c. 1890"),
        );
        assert_eq!(s.period(TimeClock::Added, &utc), Some((2026, Some(11))));
        assert_eq!(s.period(TimeClock::Connected, &utc), Some((2026, Some(12))));
        assert_eq!(s.period(TimeClock::Made, &utc), Some((1890, None)));

        let bare = stamp("2026-11-20T12:00:00+00:00", None, None);
        assert_eq!(bare.period(TimeClock::Connected, &utc), None);
        assert_eq!(bare.period(TimeClock::Made, &utc), None);
    }

    #[test]
    fn periods_are_counted_earliest_first() {
        let utc = FixedOffset::east_opt(0).unwrap();
        let stamps = vec![
            stamp("2026-11-20T12:00:00+00:00", None, Some("1905")),
            stamp("2026-11-21T12:00:00+00:00", None, Some("1890")),
            stamp("2025-03-02T12:00:00+00:00", None, Some("c. 1905")),
            stamp("2026-12-01T12:00:00+00:00", None, None),
        ];
        let added = count_periods(&stamps, TimeClock::Added, &utc);
        assert_eq!(
            added,
            vec![
                TimeBucket {
                    year: 2025,
                    month: Some(3),
                    count: 1
                },
                TimeBucket {
                    year: 2026,
                    month: Some(11),
                    count: 2
                },
                TimeBucket {
                    year: 2026,
                    month: Some(12),
                    count: 1
                },
            ]
        );
        let made = count_periods(&stamps, TimeClock::Made, &utc);
        assert_eq!(
            made,
            vec![
                TimeBucket {
                    year: 1890,
                    month: None,
                    count: 1
                },
                TimeBucket {
                    year: 1905,
                    month: None,
                    count: 2
                },
            ]
        );
    }

    #[test]
    fn blocks_in_a_period_come_in_date_order() {
        let utc = FixedOffset::east_opt(0).unwrap();
        let late = stamp("2026-11-21T12:00:00+00:00", None, None);
        let early = stamp("2026-11-02T12:00:00+00:00", None, None);
        let other = stamp("2026-10-02T12:00:00+00:00", None, None);
        let stamps = vec![late.clone(), other, early.clone()];
        assert_eq!(
            blocks_in_period(&stamps, TimeClock::Added, 2026, Some(11), &utc),
            vec![early.id, late.id]
        );
    }
}
