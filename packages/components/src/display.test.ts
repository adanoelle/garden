import { expect } from '@open-wc/testing';
import { blockDisplayName, formatDay } from '@garden/types';
import type { Block } from '@garden/types';

/** A block with only the fields a name is read from. */
function block(content: unknown, sourceTitle: string | null = null): Block {
  return { content, source_title: sourceTitle } as unknown as Block;
}

describe('blockDisplayName', () => {
  it('is never empty for a text block with nothing in it', () => {
    expect(blockDisplayName(block({ type: 'text', body: '' }))).to.equal('Text');
    expect(blockDisplayName(block({ type: 'text', body: ' \n\n ' }))).to.equal('Text');
  });

  it('puts the start of a text on one line', () => {
    const name = blockDisplayName(block({ type: 'text', body: '\n first line\nsecond ' }));
    expect(name).to.equal('first line second');
  });

  it('cuts a long text at a whole character', () => {
    const body = `${'a'.repeat(59)}😀😀 and more`;
    expect(blockDisplayName(block({ type: 'text', body }))).to.equal(`${'a'.repeat(59)}😀…`);
  });

  it('names an untitled link by its host, or says what it is', () => {
    const link = (url: string) => block({ type: 'link', url, title: null });
    expect(blockDisplayName(link('https://example.org/a/b'))).to.equal('example.org');
    expect(blockDisplayName(link('not a url'))).to.equal('Link');
  });

  it('puts a title the block was given before any it borrows', () => {
    const named = { ...block({ type: 'image', alt_text: 'A hand' }, 'Sargent'), title: 'Study' };
    expect(blockDisplayName(named as Block)).to.equal('Study');
    const blank = { ...block({ type: 'image', alt_text: 'A hand' }), title: '   ' };
    expect(blockDisplayName(blank as Block)).to.equal('A hand');
  });

  it('prefers what a block was called to what it is', () => {
    expect(blockDisplayName(block({ type: 'image', alt_text: null }, 'Sargent'))).to.equal('Sargent');
    expect(blockDisplayName(block({ type: 'image', alt_text: 'A hand' }, 'Sargent'))).to.equal('A hand');
    expect(blockDisplayName(block({ type: 'image', alt_text: null }))).to.equal('Image');
  });
});

describe('formatDay', () => {
  it('writes a day as year-month-day in local time', () => {
    expect(formatDay(new Date(2027, 0, 4, 23, 30))).to.equal('2027-01-04');
    expect(formatDay('2026-11-20T12:00:00')).to.equal('2026-11-20');
  });

  it('returns what it was given when that is not a date', () => {
    expect(formatDay('nonsense')).to.equal('nonsense');
  });
});
