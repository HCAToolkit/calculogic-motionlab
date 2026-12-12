/* Assemble the GitHub Pages site from the allowlist and run the publication gate on the assembled files.
 * Usage (from the repository root): node scripts/pages/pages-site.build.mjs [output folder, default _site]
 * Exits non-zero, and leaves no site to deploy, if a listed file is missing or any check fails. */
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pagesLicensing, pagesSiteFiles } from './pages-site.knowledge.mjs';
import { findBrokenRelativeLinks, findExternalRequests, findForbiddenText, findMissingCopyrightHolder, findTermsMismatch } from './pages-site.logic.mjs';
import { licensingTermsMarkup } from '../../docs/diagrams/anatomical-construction-research/artist-tutorial/licensing.build.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = resolve(repo, process.argv[2] ?? '_site');
const fail = findings => { console.error(`Pages site not built:\n${findings.map(f => `  - ${f}`).join('\n')}`); rmSync(out, { recursive: true, force: true }); process.exit(1); };

// 1. Copy exactly the allowlisted files.
const missing = pagesSiteFiles.filter(f => !statSync(join(repo, f.source), { throwIfNoEntry: false })?.isFile()).map(f => `missing source file ${f.source}`);
if (missing.length) fail(missing);
rmSync(out, { recursive: true, force: true });
for (const { source, site } of pagesSiteFiles) { mkdirSync(dirname(join(out, site)), { recursive: true }); copyFileSync(join(repo, source), join(out, site)); }

// 2. Check what was actually assembled, not the sources.
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [relative(out, join(dir, e.name)).split('\\').join('/')]);
const published = walk(out);
const site = Object.fromEntries(published.map(p => [p, readFileSync(join(out, p), 'utf8')]));
const terms = Object.fromEntries(pagesLicensing.termsFiles.map(p => [p, readFileSync(join(repo, p), 'utf8')]));
const publishedSet = new Set(published), expectedTerms = licensingTermsMarkup();
const findings = [
  ...published.filter(p => !pagesSiteFiles.some(f => f.site === p)).map(p => `${p}: not in the allowlist`),
  ...findForbiddenText({ ...site, ...terms }, pagesLicensing.forbiddenText),
  ...findMissingCopyrightHolder(pagesLicensing.termsFiles[0], terms[pagesLicensing.termsFiles[0]]),
  ...pagesLicensing.licensedPages.flatMap(p => site[p] === undefined ? [`${p}: licensed page is not published`] : findTermsMismatch(p, site[p], expectedTerms)),
  ...published.filter(p => p.endsWith('.html')).flatMap(p => findBrokenRelativeLinks(p, site[p], publishedSet)),
  ...published.flatMap(p => findExternalRequests(p, site[p])),
];
if (findings.length) fail(findings);
console.log(`Pages site assembled in ${relative(repo, out) || '.'}: ${published.length} files; licensing gate, relative links and external-request checks passed.`);
