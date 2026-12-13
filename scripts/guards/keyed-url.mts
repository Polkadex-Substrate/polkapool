// Read the list from keyed-url.sh once. Keep URLs, fixture markers and line
// numbers together without starting a process per file, URL or match.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2]!;
const urls = /(https?|wss?):\/\/[^"' <>)(`]+/g;
const credentials = /^((?:https?|wss?):\/\/)[^/?#]*@/;
const keyed = /\/v[0-9]+\/[A-Za-z0-9_-]{16,}|[?&](api[-_]?key|key|token|access[-_]?token)=|lb\.drpc\.(live|org)\/|\/[A-Za-z0-9_-]{32,}([/?#]|$)/;
const dead = /onfinality\.io|radiumblock\.(co|io|xyz|com)/i;

// A 20 to 31 character segment only counts with a digit. Check adjacent
// segments too, without consuming the slash that starts the next one.
function hasMediumKey(url: string): boolean {
  for (const [part] of url.matchAll(/\/[A-Za-z0-9_-]{20,31}(?=[/?#]|$)/g)) {
    if (/[0-9]/.test(part)) return true;
  }
  return false;
}

for (const file of readFileSync(0, 'utf8').split('\n')) {
  if (!file || /\.(png|jpg|ico|woff2?|car)$/.test(file)) continue;
  const bytes = readFileSync(join(root, file));
  if (bytes.subarray(0, 8192).includes(0)) continue; // binary, like grep -I
  for (const [index, line] of bytes.toString('utf8').split('\n').entries()) {
    const where = `${file}:${index + 1}`;
    if (dead.test(line)) console.log(`${where}: dead RPC vendor named (OnFinality and RadiumBlock are gone; remove the entry)`);
    if (file.startsWith('test/') && line.includes('keyed-url: fixture')) continue;
    for (const [url] of line.matchAll(urls)) {
      // Only registry tarballs in the SBOM may have long package names.
      if (file === 'dist/sbom.cdx.json' && url.startsWith('https://registry.npmjs.org/')) continue;
      if (credentials.test(url)) {
        console.log(`${where}: ${url.replace(credentials, '$1<credentials>@')} has credentials in the URL authority (keyed URLs go only in the untracked deploy env file)`);
      } else if (keyed.test(url) || hasMediumKey(url)) {
        console.log(`${where}: ${url} (looks like a key in the URL; keyed URLs go only in the untracked deploy env file)`);
      }
    }
  }
}
