//! Finding blocks by what is written about them.
//!
//! A query is a few words, each of which must be found: `sargent hands`.
//! A word can be looked for in one line of a block's caption by naming it:
//! `by:sargent`, `dated:1905`, `source:"portraits of artists"`. Quotation
//! marks keep words together. Case and accents are ignored, and a word
//! matches from its beginning, so `sarg` finds Sargent.
//!
//! This module reads a query into its parts. Looking the parts up is the
//! storage adapter's work.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{Block, BlockContent, Channel, Page};

/// A line of a block that a search can be kept to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchField {
    /// The block's own title.
    Title,
    /// Who made it. Written `by:`.
    Maker,
    /// When it was made, as written.
    Dated,
    /// The source's title and page.
    Source,
    /// Where it was found. Written `place:` or `at:`.
    Place,
    /// The note.
    Note,
    /// The words of the block itself: a text block's text, a link's title
    /// and description, alt text. Written `text:`.
    Body,
    /// Addresses: the source's, a link's, and where a file came from. Only
    /// searched when named, since the words of an address say little.
    Link,
}

impl SearchField {
    /// Every field, in the order a block's caption gives them.
    pub const ALL: [SearchField; 8] = [
        SearchField::Title,
        SearchField::Maker,
        SearchField::Dated,
        SearchField::Source,
        SearchField::Place,
        SearchField::Note,
        SearchField::Body,
        SearchField::Link,
    ];

    /// The field a name in a query stands for, if it is one.
    fn named(name: &str) -> Option<Self> {
        Some(match name.to_lowercase().as_str() {
            "title" => Self::Title,
            "by" | "maker" => Self::Maker,
            "dated" | "date" => Self::Dated,
            "source" | "from" => Self::Source,
            "place" | "at" => Self::Place,
            "note" | "notes" => Self::Note,
            "text" => Self::Body,
            "link" | "url" => Self::Link,
            _ => return None,
        })
    }

    /// Whether a word with no field named is looked for here.
    pub fn searched_by_default(self) -> bool {
        self != Self::Link
    }

    /// What a block has in this field, as one string.
    pub fn of(self, block: &Block) -> String {
        let join = |parts: &[Option<&str>]| {
            parts
                .iter()
                .flatten()
                .copied()
                .collect::<Vec<_>>()
                .join(" ")
        };
        match self {
            Self::Title => join(&[block.title.as_deref()]),
            Self::Maker => join(&[block.creator.as_deref()]),
            Self::Dated => join(&[block.original_date.as_deref()]),
            Self::Source => join(&[block.source_title.as_deref(), block.source_page.as_deref()]),
            Self::Place => join(&[block.source_place.as_deref()]),
            Self::Note => join(&[block.notes.as_deref()]),
            Self::Body => match &block.content {
                BlockContent::Text { body } => body.clone(),
                BlockContent::Link {
                    title,
                    description,
                    alt_text,
                    ..
                } => join(&[
                    title.as_deref(),
                    description.as_deref(),
                    alt_text.as_deref(),
                ]),
                BlockContent::Image { alt_text, .. } | BlockContent::Video { alt_text, .. } => {
                    join(&[alt_text.as_deref()])
                }
                BlockContent::Audio { title, artist, .. } => {
                    join(&[title.as_deref(), artist.as_deref()])
                }
            },
            Self::Link => {
                let own = match &block.content {
                    BlockContent::Link { url, .. } => Some(url.as_str()),
                    BlockContent::Image { original_url, .. }
                    | BlockContent::Video { original_url, .. }
                    | BlockContent::Audio { original_url, .. } => original_url.as_deref(),
                    BlockContent::Text { .. } => None,
                };
                join(&[block.source_url.as_deref(), own])
            }
        }
    }
}

/// One part of a query: words to find, anywhere or in one field.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchTerm {
    /// The field to look in, or None for any of the usual ones.
    pub field: Option<SearchField>,
    /// The words, in lower case, in the order given. Never empty. More
    /// than one means they were in quotation marks and must be found
    /// together, in this order.
    pub words: Vec<String>,
}

/// A query read into its parts. Every part must be found.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SearchQuery {
    pub terms: Vec<SearchTerm>,
}

impl SearchQuery {
    /// Read what was typed. Nothing typed is refused nowhere: it gives a
    /// query with no terms, which finds nothing.
    pub fn parse(input: &str) -> Self {
        let mut terms = Vec::new();
        for (field, text) in pieces(input) {
            let words = words_of(&text);
            if !words.is_empty() {
                terms.push(SearchTerm { field, words });
            }
        }
        Self { terms }
    }

    /// Whether there is nothing to look for.
    pub fn is_empty(&self) -> bool {
        self.terms.is_empty()
    }

    /// Whether a block matches, by the plain rules: case is ignored and a
    /// word matches from its beginning. Accents are not ignored here; the
    /// index in the archive does that. Used where there is no index.
    pub fn matches_block(&self, block: &Block) -> bool {
        !self.is_empty()
            && self.terms.iter().all(|term| match term.field {
                Some(field) => found_in(&term.words, &field.of(block)),
                None => SearchField::ALL
                    .iter()
                    .filter(|f| f.searched_by_default())
                    .any(|f| found_in(&term.words, &f.of(block))),
            })
    }

    /// Whether a channel matches: every part that names no field is found
    /// in its title or description. A query that names a field is about
    /// blocks, and matches no channel.
    pub fn matches_channel(&self, channel: &Channel) -> bool {
        !self.is_empty()
            && self.terms.iter().all(|term| {
                term.field.is_none()
                    && (found_in(&term.words, &channel.title)
                        || found_in(&term.words, channel.description.as_deref().unwrap_or("")))
            })
    }
}

/// What a search found.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SearchResults {
    /// Channels whose title or description matches.
    pub channels: Vec<Channel>,
    /// Blocks that match, best first, a page at a time.
    pub blocks: Page<Block>,
}

/// Split what was typed at spaces, keeping what is in quotation marks
/// together, and take a field's name off the front of each piece.
fn pieces(input: &str) -> Vec<(Option<SearchField>, String)> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    let mut push = |piece: &mut String| {
        if piece.trim().is_empty() {
            piece.clear();
            return;
        }
        let whole = std::mem::take(piece);
        let split = whole
            .split_once(':')
            .and_then(|(name, rest)| SearchField::named(name).map(|field| (field, rest)));
        match split {
            Some((field, rest)) => out.push((Some(field), rest.to_string())),
            None => out.push((None, whole)),
        }
    };
    for ch in input.chars() {
        match ch {
            '"' | '\u{201c}' | '\u{201d}' => quoted = !quoted,
            c if c.is_whitespace() && !quoted => push(&mut current),
            c => current.push(c),
        }
    }
    push(&mut current);
    out
}

/// The words in a piece of text: runs of letters and digits, in lower case.
fn words_of(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_lowercase)
        .collect()
}

/// Whether the words are in the text together and in order, the last of
/// them matching from its beginning.
fn found_in(words: &[String], text: &str) -> bool {
    let have = words_of(text);
    let n = words.len();
    n > 0
        && have.len() >= n
        && have.windows(n).any(|window| {
            window[..n - 1] == words[..n - 1] && window[n - 1].starts_with(words[n - 1].as_str())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn term(field: Option<SearchField>, words: &[&str]) -> SearchTerm {
        SearchTerm {
            field,
            words: words.iter().map(|w| w.to_string()).collect(),
        }
    }

    #[test]
    fn a_query_is_words_fields_and_quoted_runs() {
        let query = SearchQuery::parse(r#"Sargent by:degas source:"Portraits of Artists" 1905"#);
        assert_eq!(
            query.terms,
            vec![
                term(None, &["sargent"]),
                term(Some(SearchField::Maker), &["degas"]),
                term(Some(SearchField::Source), &["portraits", "of", "artists"]),
                term(None, &["1905"]),
            ]
        );
    }

    #[test]
    fn what_is_not_a_field_is_only_words() {
        // An unknown name before a colon is part of the words.
        let query = SearchQuery::parse("ratio:3:2 o'clock");
        assert_eq!(
            query.terms,
            vec![
                term(None, &["ratio", "3", "2"]),
                term(None, &["o", "clock"])
            ]
        );
        // A field with nothing after it, and punctuation alone, are dropped.
        assert!(SearchQuery::parse("by: -- \"\"  ").is_empty());
        assert!(SearchQuery::parse("").is_empty());
    }

    #[test]
    fn a_block_matches_when_every_part_is_found() {
        let mut block = Block::image("images/a.jpg", "image/jpeg");
        block.title = Some("Study of clasped hands".into());
        block.creator = Some("John Singer Sargent".into());
        block.source_url = Some("https://example.org/art/hands".into());

        let matches = |q: &str| SearchQuery::parse(q).matches_block(&block);
        assert!(matches("sarg hands"));
        assert!(matches("by:sargent"));
        assert!(matches("\"clasped hands\""));
        assert!(matches("\"singer sarg\""));
        assert!(!matches("\"hands clasped\""));
        assert!(!matches("title:sargent"));
        assert!(!matches("sargent degas"));
        // An address is searched only by name.
        assert!(!matches("example"));
        assert!(matches("link:example"));
        // Nothing asked finds nothing.
        assert!(!matches(""));
    }

    #[test]
    fn a_channel_matches_on_its_title_or_description() {
        let mut channel = Channel::new("Hands");
        channel.description = Some("studies in oil".into());

        let matches = |q: &str| SearchQuery::parse(q).matches_channel(&channel);
        assert!(matches("hand"));
        assert!(matches("oil hands"));
        assert!(!matches("feet"));
        assert!(!matches("by:hands"));
    }
}
