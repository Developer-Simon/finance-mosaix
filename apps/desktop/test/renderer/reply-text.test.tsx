import { render } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { ReplyText } from '../../src/renderer/src/assistant/replyText';

const show = (text: string) => render(<ReplyText text={text} />).container.firstElementChild!;

describe('ReplyText', () => {
  test('a blank line separates paragraphs', () => {
    const el = show('eins\n\nzwei');
    expect([...el.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['eins', 'zwei']);
  });

  test('a single break stays', () => {
    const el = show('eins\nzwei');
    expect(el.querySelectorAll('p')).toHaveLength(1);
    expect(el.querySelectorAll('br')).toHaveLength(1);
  });

  test('dash and star lines become a list, also right after a sentence', () => {
    const el = show('Dazu:\n- a\n* b');
    expect(el.querySelector('p')!.textContent).toBe('Dazu:');
    expect([...el.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual(['a', 'b']);
  });

  test('numbered lines become an ordered list that keeps its numbers', () => {
    const el = show('1. a\n2. b\n\n3. c');
    const lists = el.querySelectorAll('ol');
    expect(lists).toHaveLength(2);
    expect(lists[0]!.querySelectorAll('li')).toHaveLength(2);
    expect(lists[1]!.start).toBe(3);
  });

  test('double stars are bold, also in list items', () => {
    const el = show('ein **fetter** Teil\n- **x**');
    expect([...el.querySelectorAll('strong')].map((s) => s.textContent)).toEqual(['fetter', 'x']);
    expect(el.textContent).not.toContain('*');
  });

  test('an unclosed double star stays', () => {
    const el = show('ein **offener Teil');
    expect(el.querySelector('strong')).toBeNull();
    expect(el.textContent).toBe('ein **offener Teil');
  });

  test('headings become bold paragraphs', () => {
    const el = show('## Titel\nText\n#1 bleibt');
    expect(el.querySelector('p > strong')!.textContent).toBe('Titel');
    expect(el.querySelector('h1, h2, h3')).toBeNull();
    expect(el.textContent).toContain('#1 bleibt');
  });

  test('links, images and html stay literal', () => {
    const text = '[x](https://example.org) ![y](https://example.org/a.png) <b>z</b> <script>1</script>';
    const el = show(text);
    expect(el.querySelector('a, img, script, b')).toBeNull();
    expect(el.textContent).toBe(text);
  });
});
