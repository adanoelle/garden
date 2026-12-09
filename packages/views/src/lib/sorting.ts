import { garden } from '@garden/types';
import type { Channel } from '@garden/types';

const PAGE = 100;

/** Every channel, newest first. The backend hands them out a page at a time. */
export async function listAllChannels(): Promise<Channel[]> {
  const all: Channel[] = [];
  for (;;) {
    const page = await garden.channels.list({ limit: PAGE, offset: all.length });
    all.push(...page.items);
    if (page.items.length < PAGE) return all;
  }
}

/** Show a caught error the way the pages do. */
export function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e && 'message' in e) {
    return `${String(e.code)}: ${String(e.message)}`;
  }
  return String(e);
}
