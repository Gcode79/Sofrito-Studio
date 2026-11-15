// Hermetic test bootstrap: teach Node to import .html files as text modules,
// mirroring how the Cloudflare Workers build (wrangler text rules) resolves
// `import x from '../emails/<file>.html'` in src/lib/email.js.
//
// Usage (from the pivot-site directory):
//   node --import ./tests/html-loader.mjs --test tests/<file>.test.mjs
//
// The hooks run in a loader thread via node:module register(); the load hook
// returns each .html file's text as `export default <string>`. Default
// resolution already produces the correct file URL for these specifiers, so
// only a load hook is needed.
import { register } from 'node:module';

const hooksSource = `
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function load(url, context, nextLoad) {
  if (url.endsWith('.html')) {
    const text = await readFile(fileURLToPath(url), 'utf8');
    return {
      format: 'module',
      source: 'export default ' + JSON.stringify(text) + ';',
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
`;

register('data:text/javascript,' + encodeURIComponent(hooksSource));
