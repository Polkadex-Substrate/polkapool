// Static markup for the browser review captures. Form properties do not
// survive outerHTML unless the corresponding attributes are set on the copy.
export function payoutPreview(source: HTMLElement): string {
  const copy = source.cloneNode(true) as HTMLElement;
  const options = source.querySelectorAll('option');
  copy.querySelectorAll('option').forEach((option, i) => option.toggleAttribute('selected', options[i]!.selected));
  const inputs = source.querySelectorAll('input');
  copy.querySelectorAll('input').forEach((field, i) => {
    field.setAttribute('value', inputs[i]!.value);
    field.toggleAttribute('checked', inputs[i]!.checked);
  });
  const workspace = source.closest<HTMLElement>('.trade-workspace')!.cloneNode(false) as HTMLElement;
  workspace.append(copy);
  return workspace.outerHTML;
}
