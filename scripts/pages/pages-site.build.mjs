/* Assemble the GitHub Pages site from the allowlist and run the publication gate on the assembled files.
 * Usage (from the repository root): node scripts/pages/pages-site.build.mjs [output folder, default _site]
 * Destinations follow findOutputDirectoryProblems (pages-site.logic.mjs): <repo>/_site is reserved for this output and is cleared first;
 * any other destination must be outside the repository and new or empty. A rejected destination is never read, written or deleted.
 * A failed build (missing source or failed check) leaves no site: _site is removed, a folder the builder created is removed,
 * and an empty folder it was given is emptied again. */
import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pagesLicensing, pagesSiteFiles } from './pages-site.knowledge.mjs';
import { findBrokenRelativeLinks, findExternalRequests, findForbiddenText, findMissingCopyrightHolder, findOutputDirectoryProblems, findTermsMismatch } from './pages-site.logic.mjs';
import { licensingTermsMarkup } from '../../docs/diagrams/anatomical-construction-research/artist-tutorial/licensing.build.mjs';

const slash = p => p.split('\\').join('/');
const entry = p => { try { return lstatSync(p); } catch { return null; } };
// Real path of a location that may not exist yet: resolve symlinks in its nearest existing ancestor. A dangling symlink stays as it is (and is refused as not a directory).
const realPath = p => { if (!entry(p)) return join(realPath(dirname(p)), basename(p)); try { return realpathSync(p); } catch { return p; } };
const repo = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const requested = resolve(repo, process.argv[2] ?? '_site');
const out = realPath(requested);
const report = findings => console.error(`Pages site not built:\n${findings.map(f => `  - ${f}`).join('\n')}`);

// 0. The destination must be one the builder owns by rule. Protected paths are refused before anything is inspected.
const { problems, reserved } = findOutputDirectoryProblems({
  out: slash(out), repo: slash(repo),
  inspect: () => { const e = entry(out); return { exists: !!e, isDirectory: !!e?.isDirectory(), isEmpty: !!e?.isDirectory() && readdirSync(out).length === 0 }; },
});
if (problems.length) { report(problems); process.exit(1); }
const createdHere = !entry(out);

// Everything under the destination is the builder's from here on: _site is reserved, and any other destination was new or empty.
const clear = () => { if (reserved || createdHere) rmSync(out, { recursive: true, force: true }); else for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true, force: true }); };
const fail = findings => { report(findings); clear(); process.exit(1); };
if (reserved) clear();

const missing = pagesSiteFiles.filter(f => !statSync(join(repo, f.source), { throwIfNoEntry: false })?.isFile()).map(f => `missing source file ${f.source}`);
if (missing.length) fail(missing);

// 1. Copy exactly the allowlisted files.
for (const { source, site } of pagesSiteFiles) { mkdirSync(dirname(join(out, site)), { recursive: true }); copyFileSync(join(repo, source), join(out, site)); }

// 2. Check what was actually assembled, not the sources.
const sitePaths = new Set(pagesSiteFiles.map(f => f.site));
const contents = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? contents(join(dir, e.name)) : [slash(relative(out, join(dir, e.name)))]);
const published = contents(out);
const site = Object.fromEntries(published.map(p => [p, readFileSync(join(out, p), 'utf8')]));
const terms = Object.fromEntries(pagesLicensing.termsFiles.map(p => [p, readFileSync(join(repo, p), 'utf8')]));
const publishedSet = new Set(published), expectedTerms = licensingTermsMarkup();
const findings = [
  ...published.filter(p => !sitePaths.has(p)).map(p => `${p}: not in the allowlist`),
  ...findForbiddenText({ ...site, ...terms }, pagesLicensing.forbiddenText),
  ...findMissingCopyrightHolder(pagesLicensing.termsFiles[0], terms[pagesLicensing.termsFiles[0]]),
  ...pagesLicensing.licensedPages.flatMap(p => site[p] === undefined ? [`${p}: licensed page is not published`] : findTermsMismatch(p, site[p], expectedTerms)),
  ...published.filter(p => p.endsWith('.html')).flatMap(p => findBrokenRelativeLinks(p, site[p], publishedSet)),
  ...published.flatMap(p => findExternalRequests(p, site[p])),
];
if (findings.length) fail(findings);
console.log(`Pages site assembled in ${slash(relative(repo, out)) || '.'}: ${published.length} files; licensing gate, relative links and static external-resource checks passed.`);
