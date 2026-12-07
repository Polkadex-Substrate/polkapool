// A strict reader for the YAML our GitHub workflow files use, so tests can
// assert the structure of a workflow (and run its steps) instead of scanning
// its text. The project has no YAML library and this is not a reason to add
// one: the subset is block mappings and sequences, `|` and `|-` block
// scalars, plain, single-quoted and double-quoted scalars, flow sequences of
// scalars, and # comments. Anything else (anchors, aliases, tags, flow
// mappings, folded scalars, tabs, several documents, duplicate keys, a plain
// scalar holding ": ") throws, so a construct this reader does not understand
// fails the test instead of being misread.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export type Yaml = string | number | boolean | null | Yaml[] | { [k: string]: Yaml };

const KEY = /^([A-Za-z0-9_][A-Za-z0-9_.-]*|"[^"\\]*"|'[^']*')\s*:(?=\s|$)/;
const indentOf = (s: string) => s.length - s.trimStart().length;
const blankOrComment = (s: string) => /^\s*(#.*)?$/.test(s);

export function parseYaml(src: string): Yaml {
  if (src.includes('\t')) throw new Error('workflow YAML: tab characters are not supported');
  const raw = src.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  const fail = (n: number, msg: string): never => { throw new Error(`workflow YAML line ${n}: ${msg}`); };
  const peek = () => {
    while (i < raw.length && blankOrComment(raw[i]!)) i++;
    return i < raw.length ? { n: i + 1, indent: indentOf(raw[i]!), text: raw[i]!.trim() } : undefined;
  };
  const isItem = (t: string) => t === '-' || t.startsWith('- ');

  // A quoted scalar starting at s[0]; returns the value and the index after the closing quote.
  const quoted = (s: string, n: number): [string, number] => {
    const q = s[0]!;
    let out = '';
    for (let k = 1; k < s.length; k++) {
      const c = s[k]!;
      if (q === "'" && c === "'") { if (s[k + 1] === "'") { out += "'"; k++; continue; } return [out, k + 1]; }
      if (q === '"' && c === '"') return [out, k + 1];
      if (q === '"' && c === '\\') {
        const e = s[++k] ?? '';
        const esc: Record<string, string> = { '\\': '\\', '"': '"', n: '\n', t: '\t' };
        if (!(e in esc)) fail(n, `unsupported escape \\${e}`);
        out += esc[e]; continue;
      }
      out += c;
    }
    return fail(n, 'unterminated quoted scalar');
  };
  const typed = (v: string): Yaml => {
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (v === 'null' || v === '~') return null;
    if (/^-?(0|[1-9][0-9]*)$/.test(v)) return Number(v);
    return v;
  };
  const flow = (s: string, n: number): Yaml[] => {
    const body = s.replace(/\s+#.*$/, '');
    if (!body.endsWith(']')) fail(n, 'a flow sequence must end on its line');
    const inner = body.slice(1, -1);
    const items: Yaml[] = [];
    let k = 0;
    for (;;) {
      while (inner[k] === ' ') k++;
      if (k >= inner.length) return items;
      if (inner[k] === '"' || inner[k] === "'") {
        const [q, end] = quoted(inner.slice(k), n);
        items.push(q); k += end;
      } else {
        const end = inner.indexOf(',', k) < 0 ? inner.length : inner.indexOf(',', k);
        const word = inner.slice(k, end).trim();
        if (word === '' || /^[[\]{}&*!|>%@`]/.test(word)) fail(n, `unsupported flow item "${word}"`);
        items.push(typed(word)); k = end;
      }
      while (inner[k] === ' ') k++;
      if (k < inner.length && inner[k++] !== ',') fail(n, 'expected , in a flow sequence');
    }
  };
  const scalar = (s: string, n: number): Yaml => {
    if (s.startsWith('"') || s.startsWith("'")) {
      const [v, end] = quoted(s, n);
      if (!blankOrComment(s.slice(end))) fail(n, `text after a quoted scalar: ${s.slice(end).trim()}`);
      return v;
    }
    if (s.startsWith('[')) return flow(s, n);
    if (/^[&*!{}>%@`|]/.test(s) || s.startsWith('? ') || s.startsWith('---')) fail(n, `unsupported YAML: ${s}`);
    const v = s.replace(/\s+#.*$/, '');
    if (/:(\s|$)/.test(v)) fail(n, `a plain scalar may not contain ": " (quote it or use a block scalar): ${v}`);
    return typed(v);
  };
  const block = (parentIndent: number, header: string, n: number): string => {
    if (!/^\|-?\s*(#.*)?$/.test(header)) fail(n, `unsupported block scalar header ${header}`);
    const lines: string[] = [];
    let at = -1;
    while (i < raw.length) {
      const s = raw[i]!;
      if (s.trim() === '') { lines.push(''); i++; continue; }
      const ind = indentOf(s);
      if (ind <= parentIndent) break;
      if (at < 0) at = ind;
      if (ind < at) fail(i + 1, 'a line inside a block scalar is less indented than its first line');
      lines.push(s.slice(at)); i++;
    }
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    const body = lines.join('\n');
    return header.startsWith('|-') ? body : `${body}\n`;
  };
  const after = (indent: number) => { const l = peek(); if (l && l.indent > indent) fail(l.n, 'unexpected indentation'); };
  const value = (indent: number, rest: string, n: number): Yaml => {
    if (blankOrComment(rest)) { const next = peek(); return next && next.indent > indent ? node(next.indent) : null; }
    if (rest.startsWith('|') || rest.startsWith('>')) return block(indent, rest, n);
    return scalar(rest, n);
  };
  const map = (indent: number): Yaml => {
    const out: Record<string, Yaml> = {};
    for (let l = peek(); l && l.indent === indent; l = peek()) {
      if (isItem(l.text)) fail(l.n, 'a sequence item where a mapping key was expected');
      const m = KEY.exec(l.text) ?? fail(l.n, `not a "key: value" line: ${l.text}`);
      const key = m[1]!.replace(/^(["'])(.*)\1$/, '$2');
      if (Object.prototype.hasOwnProperty.call(out, key)) fail(l.n, `duplicate key ${key}`);
      i++;
      out[key] = value(indent, l.text.slice(m[0].length).trim(), l.n);
    }
    after(indent);
    return out;
  };
  const seq = (indent: number): Yaml => {
    const out: Yaml[] = [];
    for (let l = peek(); l && l.indent === indent && isItem(l.text); l = peek()) {
      const item = l.text.slice(1);
      const t = item.trimStart();
      const at = indent + 1 + (item.length - t.length);
      if (KEY.test(t)) { raw[i] = ' '.repeat(at) + t; out.push(map(at)); continue; }
      if (isItem(t)) fail(l.n, 'a sequence inside a sequence item on one line is not supported');
      i++;
      out.push(value(indent, t, l.n));
    }
    after(indent);
    return out;
  };
  function node(indent: number): Yaml { return isItem(peek()!.text) ? seq(indent) : map(indent); }
  const first = peek();
  if (!first) return null;
  if (first.indent !== 0) fail(first.n, 'the document must start at column 1');
  const doc = node(0);
  const rest = peek();
  if (rest) fail(rest.n, 'text after the document');
  return doc;
}

export interface Step { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, Yaml> }
export interface Job { 'runs-on'?: string; needs?: string | string[]; environment?: string | { name: string }; permissions?: Yaml; env?: Yaml; if?: string; outputs?: Record<string, string>; steps: Step[] }
export interface Workflow { name?: string; on: Record<string, Yaml>; permissions?: Yaml; concurrency?: Record<string, Yaml>; env?: Yaml; jobs: Record<string, Job> }

export const readWorkflow = (path: string): Workflow => parseYaml(readFileSync(path, 'utf8')) as unknown as Workflow;

/** Replaces each ${{ expr }} with known[expr]; an expression not in `known` throws. */
export function resolve(text: string, known: Record<string, string>): string {
  return text.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, e: string) => {
    if (!(e in known)) throw new Error(`unknown workflow expression ${e}`);
    return known[e]!;
  });
}

/** Runs a step's `run` as GitHub runs it on Linux (bash --noprofile --norc -eo pipefail), with its own env resolved. */
export function runStep(step: Step, o: { cwd: string; env: NodeJS.ProcessEnv; known?: Record<string, string> }) {
  if (typeof step.run !== 'string') throw new Error(`step ${step.name ?? '?'} has no run`);
  const env: NodeJS.ProcessEnv = { ...o.env };
  for (const [k, v] of Object.entries(step.env ?? {})) env[k] = resolve(String(v), o.known ?? {});
  const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], { cwd: o.cwd, env, encoding: 'utf8' });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}
