// The index.html that postbuild gets from vite build: it holds the root link-preview tags (vite.config.ts), from
// which postbuild writes the share pages (issue #187, DECISIONS 280). Read with a dynamic import, so a test file
// that uses it still loads without src/config/pages.ts and only its postbuild tests fail.
import { TESTNET } from '../../src/config/networks.ts';

export async function builtIndex(): Promise<string> {
  const { previewTags } = await import('../../src/config/pages.ts');
  return `<!doctype html><html><head>\n    ${previewTags(TESTNET, 'swap', true)}\n</head><body></body></html>\n`;
}
