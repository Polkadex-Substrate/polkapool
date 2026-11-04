// The structure rule axe checks (definition-list): a <dl> may directly hold
// only <dt>, <dd>, <script>, <template> or <div> wrappers, a wrapper may hold
// only <dt> and <dd>, and none of them may carry a role of its own (a role on
// a <dd> or <dt> takes it out of the definition list for assistive software).
const ITEMS = new Set(['dt', 'dd']);
const SILENT = new Set(['script', 'template']);

/** One line per breach found in every <dl> under `root`; an empty list means the markup is valid. */
export function definitionListBreaches(root: ParentNode): string[] {
  const out: string[] = [];
  root.querySelectorAll('dl').forEach((dl, i) => {
    const at = `dl#${i}`;
    for (const child of Array.from(dl.children)) {
      const tag = child.tagName.toLowerCase();
      if (child.hasAttribute('role')) out.push(`${at}: <${tag}> carries role="${child.getAttribute('role')}"`);
      if (ITEMS.has(tag) || SILENT.has(tag)) continue;
      if (tag !== 'div') { out.push(`${at}: <${tag}> is a direct child`); continue; }
      for (const inner of Array.from(child.children)) {
        const innerTag = inner.tagName.toLowerCase();
        if (inner.hasAttribute('role')) out.push(`${at}: <div><${innerTag}> carries role="${inner.getAttribute('role')}"`);
        if (!ITEMS.has(innerTag) && !SILENT.has(innerTag)) out.push(`${at}: <div> wraps <${innerTag}>`);
      }
    }
  });
  return out;
}
