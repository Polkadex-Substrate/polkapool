/** Request a JSON download. Returning confirms the click did not throw, not that a file was saved. */
export function downloadJson(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    try { link.click(); } finally { link.remove(); }
  } finally {
    // Give the browser time to start consuming the URL; cleanup survives page-component
    // unmounts and does not retain its services or history. This is not a download-completion timer.
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* cleanup cannot undo a download request */ } }, 1000);
  }
}
