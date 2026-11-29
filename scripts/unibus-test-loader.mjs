import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
registerHooks({ resolve(specifier, context, nextResolve) {
  let candidate = specifier.startsWith('@/') ? pathToFileURL(path.join(root, specifier.slice(2))).href : specifier;
  if ((candidate.startsWith('file:') || candidate.startsWith('.')) && context.parentURL) {
    const url = new URL(candidate, context.parentURL);
    if (!path.extname(url.pathname) && existsSync(fileURLToPath(url) + '.ts')) candidate = url.href + '.ts';
  }
  const resolved = nextResolve(candidate, context);
  return resolved.url.endsWith('.json') ? { ...resolved, importAttributes: { type: 'json' } } : resolved;
} });
