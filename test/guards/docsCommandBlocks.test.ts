// Command blocks in the docs are pasted into the CEO's zsh, where "#" is not
// a comment at an interactive prompt: the shell runs the words after it as
// arguments. So no shell block in docs/ or the README may hold a "#" comment;
// the explanation goes in the prose around the block. The checker is proved
// failing on bad samples before the real files are trusted.

import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHELL_LANGS = new Set(['', 'sh', 'bash', 'shell', 'zsh', 'console']);

/** Line numbers (1-based) inside shell code fences that start with "#" or carry a " #" comment. */
function commentLinesInShellBlocks(markdown: string): number[] {
  const hits: number[] = [];
  let open = false, lang = '';
  markdown.split('\n').forEach((line, i) => {
    const fence = /^\s*```\s*(\w*)/.exec(line);
    if (fence) { open = !open; lang = open ? (fence[1] ?? '').toLowerCase() : ''; return; }
    if (open && SHELL_LANGS.has(lang) && /(^\s*#)|(\s#(\s|$))/.test(line)) hits.push(i + 1);
  });
  return hits;
}

describe('docs: pasted command blocks hold no # comments', () => {
  test('the checker finds a trailing comment and a comment line in sh, bash and bare blocks, and ignores prose, other languages and quoted URLs', () => {
    expect(commentLinesInShellBlocks('```sh\nnode --version   # Node 22\n```')).toEqual([2]);
    expect(commentLinesInShellBlocks('text\n```bash\n# first\nls\n```')).toEqual([3]);
    expect(commentLinesInShellBlocks('```\nls #\n```')).toEqual([2]);
    expect(commentLinesInShellBlocks('a # b\n```ts\nconst a = 1; // x # y\n```\n```sh\nopen http://x/#frag\n```')).toEqual([]);
  });
  const files = [join(REPO, 'README.md'), ...readdirSync(join(REPO, 'docs')).filter((f) => f.endsWith('.md')).map((f) => join(REPO, 'docs', f))];
  test.each(files.map((f) => [f.slice(REPO.length + 1), f]))('%s', (_name, path) => {
    const hits = commentLinesInShellBlocks(readFileSync(path as string, 'utf8'));
    expect(hits, `${_name}: a "#" comment inside a command block at line(s) ${hits.join(', ')}; move the explanation outside the block (zsh does not treat # as a comment when pasted)`).toEqual([]);
  });
});
