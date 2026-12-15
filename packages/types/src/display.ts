/**
 * How Garden writes things for a reader: a block's name and a date.
 *
 * Every page and component uses these, so a block is called the same thing
 * and a date is written the same way wherever it appears.
 */

import type { Block } from "./generated/Block.js";

/** The longest a name taken from a text block's body may be, in characters. */
const NAME_LENGTH = 60;

function hostname(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

/** The start of a text, on one line, cut at a whole character. */
function excerpt(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  // Array.from splits by code point, so a cut never lands inside an emoji.
  const characters = Array.from(line);
  if (characters.length <= NAME_LENGTH) return line;
  return `${characters.slice(0, NAME_LENGTH).join("").trimEnd()}…`;
}

/**
 * The name a block goes by: its own title, else what its content or source
 * is called, else what it is.
 * Never empty.
 */
export function blockDisplayName(block: Block): string {
  // A name the block was given comes before any it borrows.
  const given = block.title?.trim();
  if (given) return given;

  const content = block.content;
  switch (content.type) {
    case "text":
      return excerpt(content.body) || block.source_title || "Text";
    case "link":
      return content.title || block.source_title || hostname(content.url) || "Link";
    case "image":
      return content.alt_text || block.source_title || "Image";
    case "video":
      return content.alt_text || block.source_title || "Video";
    case "audio":
      return content.title || content.artist || block.source_title || "Audio";
    default:
      return "Block";
  }
}

/**
 * A moment as a day, year-month-day, in local time: `2026-11-20`.
 * A value that is not a date is returned as it was given.
 */
export function formatDay(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
