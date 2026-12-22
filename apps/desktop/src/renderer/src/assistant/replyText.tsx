import { Fragment, type ReactNode } from 'react';

type Block =
  | { type: 'p'; lines: string[] }
  | { type: 'ul'; lines: string[] }
  | { type: 'ol'; lines: string[]; start: number }
  | { type: 'h'; lines: string[] };

function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  const add = (block: Block) => {
    blocks.push(block);
    open = block;
  };

  for (const line of text.split(/\r?\n/)) {
    const current = open as Block | null;
    const heading = /^#{1,6} +(.*)$/.exec(line);
    const bullet = /^[-*] +(.*)$/.exec(line);
    const number = /^(\d+)\. +(.*)$/.exec(line);
    if (line.trim() === '') {
      open = null;
    } else if (heading) {
      add({ type: 'h', lines: [heading[1]!] });
      open = null;
    } else if (bullet) {
      if (current?.type === 'ul') current.lines.push(bullet[1]!);
      else add({ type: 'ul', lines: [bullet[1]!] });
    } else if (number) {
      if (current?.type === 'ol') current.lines.push(number[2]!);
      else add({ type: 'ol', lines: [number[2]!], start: Number(number[1]) });
    } else if (current?.type === 'p') {
      current.lines.push(line);
    } else if (current && /^\s/.test(line)) {
      // Eingerückte Fortsetzung eines Listenpunkts.
      current.lines[current.lines.length - 1] += ` ${line.trim()}`;
    } else {
      add({ type: 'p', lines: [line] });
    }
  }
  return blocks;
}

// Nur **x** wird ausgezeichnet; alles andere bleibt Text, den React maskiert.
function inline(line: string): ReactNode[] {
  return line.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 === 1 ? <strong key={i}>{part}</strong> : part));
}

export function ReplyText({ text }: { text: string }): JSX.Element {
  return (
    <div className="as-reply">
      {blocksOf(text).map((block, i) => {
        if (block.type === 'h') return <p key={i}><strong>{inline(block.lines[0]!)}</strong></p>;
        if (block.type === 'p') {
          return (
            <p key={i}>
              {block.lines.map((line, j) => (
                <Fragment key={j}>{j > 0 && <br />}{inline(line)}</Fragment>
              ))}
            </p>
          );
        }
        const items = block.lines.map((line, j) => <li key={j}>{inline(line)}</li>);
        return block.type === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i} start={block.start}>{items}</ol>;
      })}
    </div>
  );
}
