/* Assemble the GitHub Pages site from the allowlist and run the publication gate on the assembled files.
 * Usage (from the repository root): node scripts/pages/pages-site.build.mjs [output folder, default _site]
 * The output folder must satisfy findOutputDirectoryProblems (pages-site.logic.mjs): a rejected destination is never written to or deleted.
 * The builder deletes only the allowlisted files it writes, and the folders it emptied. It exits non-zero, and leaves no site to deploy,
 * if a listed file is missing or any check fails. */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pagesLicensing, pagesSiteFiles } from './pages-site.knowledge.mjs';
import { findBrokenRelativeLinks, findExternalRequests, findForbiddenText, findMissingCopyrightHolder, findOutputDirectoryProblems, findTermsMismatch } from './pages-site.logic.mjs';
import { licensingTermsMarkup } from '../../docs/diagrams/anatomical-construction-research/artist-tutorial/licensing.build.mjs';

const slash = p => p.split('\\').join('/');
// Real path of a location that may not exist yet: resolve symlinks in its nearest existing ancestor.
const realPath = p => existsSync(p) ? realpathSync(p) : join(realPath(dirname(p)), basename(p));
const repo = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const out = realPath(resolve(repo, process.argv[2] ?? '_site'));
const sitePaths = new Set(pagesSiteFiles.map(f => f.site));
const report = findings => console.error(`Pages site not built:\n${findings.map(f => `  - ${f}`).join('\n')}`);

// 0. The output directory must be one the builder may write to and clean.
const contents = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() && !e.isSymbolicLink() ? contents(join(dir, e.name)) : [slash(relative(out, join(dir, e.name)))]);
const outExists = existsSync(out) || (() => { try { lstatSync(out); return true; } catch { return false; } })();
const outIsDirectory = outExists && lstatSync(out).isDirectory();
const existedEmpty = outIsDirectory && readdirSync(out).length === 0;
const problems = findOutputDirectoryProblems({ out: slash(out), repo: slash(repo), existing: outExists ? (outIsDirectory ? contents(out) : []) : null, outIsDirectory, sitePaths });
if (problems.length) { report(problems); process.exit(1); }

// Remove only allowlisted site files, then folders left empty; keep a folder that existed empty before this run.
const clean = () => {
  for (const site of sitePaths) rmSync(join(out, site), { force: true });
  const dirs = [...new Set([...sitePaths].flatMap(s => s.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))].sort((a, b) => b.length - a.length);
  for (const d of dirs) if (existsSync(join(out, d)) && readdirSync(join(out, d)).length === 0) rmdirSync(join(out, d));
  if (!existedEmpty && existsSync(out) && readdirSync(out).length === 0) rmdirSync(out);
};
const fail = findings => { report(findings); clean(); process.exit(1); };

// 1. Copy exactly the allowlisted files.
const missing = pagesSiteFiles.filter(f => !statSync(join(repo, f.source), { throwIfNoEntry: false })?.isFile()).map(f => `missing source file ${f.source}`);
if (missing.length) { report(missing); process.exit(1); }
clean();
for (const { source, site } of pagesSiteFiles) { mkdirSync(dirname(join(out, site)), { recursive: true }); copyFileSync(join(repo, source), join(out, site)); }

// 2. Check what was actually assembled, not the sources.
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
