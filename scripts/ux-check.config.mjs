// What the UX check (ux-check.mjs) reads in this repository.
export default {
  // What a user sees. The list of words the copy may not use is not under src/.
  files: /^(?:index\.html$|src\/.+\.(?:css|tsx?)$)/,
  skip: /\.(?:test|spec)\./,
  // The only file where a colour may be written, as a custom property (docs/DESIGN.md).
  tokens: ['src/ui/styles.css'],
  // "none": this product uses none. "token": only as a custom property in a token file.
  gradients: 'none',
  // What 1rem is, in px.
  rootPx: 16,
  // What a branch is compared with outside a pull request.
  bases: ['main/main', 'origin/main', 'main'],
  // Until this day the check only reports.
  blockFrom: '2027-01-02',
};
