/* Run: node --test scripts/pages/pages-site.test.mjs (from the repository root). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pagesLicensing, pagesSiteFiles } from './pages-site.knowledge.mjs';
import { findBrokenRelativeLinks, findExternalRequests, findForbiddenText, findMissingCopyrightHolder, findTermsMismatch } from './pages-site.logic.mjs';

const terms = '<section id="licensing-terms">TERMS</section>';
const page = body => `<!doctype html><html><body>${body}<script>run()</script>${terms}</body></html>`;

test('allowlist publishes only generated pages and SVG figures, each once', () => {
  const sites = pagesSiteFiles.map(f => f.site);
  assert.equal(new Set(sites).size, sites.length);
  for (const { source, site } of pagesSiteFiles) {
    assert.match(site, /\.(html|svg)$/);
    assert.ok(existsSync(source), source);
  }
  const figures = readdirSync('docs/diagrams/anatomical-construction-research/figures').filter(f => f.endsWith('.svg'));
  assert.deepEqual(sites.filter(s => s.startsWith('figures/')).sort(), figures.map(f => 'figures/' + f).sort(), 'every committed figure is listed, and nothing else');
  for (const p of pagesLicensing.licensedPages) assert.ok(sites.includes(p), p);
});

test('forbidden text: placeholder and draft notices are found, case-insensitively', () => {
  const f = findForbiddenText({ 'a.html': 'Copyright (c) 2026 [COPYRIGHT HOLDER TO BE CONFIRMED BY THE OWNER]', 'b.md': '> **DRAFT, SUBJECT TO legal review**', 'c.html': 'final' }, pagesLicensing.forbiddenText);
  assert.ok(f.some(x => x.startsWith('a.html')));
  assert.ok(f.some(x => x.startsWith('b.md')));
  assert.ok(!f.some(x => x.startsWith('c.html')));
});

test('copyright holder: present, and not a placeholder', () => {
  assert.deepEqual(findMissingCopyrightHolder('LICENSE', 'MIT License\n\nCopyright (c) 2026 A Holder\n'), []);
  assert.equal(findMissingCopyrightHolder('LICENSE', 'MIT License\n\nCopyright (c) 2026 [HOLDER]\n').length, 1);
  assert.equal(findMissingCopyrightHolder('LICENSE', 'MIT License\n').length, 1);
});

test('embedded terms: must match current terms exactly, once, after the last script', () => {
  assert.deepEqual(findTermsMismatch('p', page(''), terms), []);
  assert.match(findTermsMismatch('p', page('').replace('TERMS', 'OLD TERMS'), terms)[0], /do not match/);
  assert.match(findTermsMismatch('p', page(terms), terms)[0], /2 times/);
  assert.match(findTermsMismatch('p', `<body>${terms}<script>x</script></body>`, terms)[0], /not after/);
});

test('relative links: resolve within the site; root-relative and escaping links fail', () => {
  const published = new Set(['gallery.html', 'artist-tutorial/index.html']);
  assert.deepEqual(findBrokenRelativeLinks('artist-tutorial/index.html', '<a href="../gallery.html">g</a><a href="#eyes">e</a><a href="https://github.com/x">x</a>', published), []);
  assert.equal(findBrokenRelativeLinks('artist-tutorial/index.html', '<a href="../source.html">s</a>', published).length, 1);
  assert.equal(findBrokenRelativeLinks('artist-tutorial/index.html', '<a href="/gallery.html">s</a>', published).length, 1);
  assert.equal(findBrokenRelativeLinks('gallery.html', '<a href="../outside.html">s</a>', published).length, 1);
});

test('external requests: resources from another origin fail; ordinary links pass', () => {
  assert.deepEqual(findExternalRequests('p', '<a href="https://github.com/x">x</a><svg xmlns="http://www.w3.org/2000/svg"></svg><img src="data:image/png;base64,AA">'), []);
  for (const bad of ['<script src="https://cdn.example/x.js"></script>', '<link rel="stylesheet" href="//cdn.example/x.css">', '<img src="http://example/x.png">', '<iframe src="https://example"></iframe>', '<style>@import url(https://fonts.example/x.css)</style>', '<div style="background:url(https://example/x.png)">', '<svg><use xlink:href="https://example/s.svg#a"/></svg>'])
    assert.equal(findExternalRequests('p', bad).length >= 1, true, bad);
});

test('build: assembles exactly the allowlist from the committed files and passes the gate', () => {
  const out = mkdtempSync(join(tmpdir(), 'pages-site-'));
  try {
    execFileSync(process.execPath, ['scripts/pages/pages-site.build.mjs', out], { stdio: 'pipe' });
    for (const { source, site } of pagesSiteFiles) assert.equal(readFileSync(join(out, site), 'utf8'), readFileSync(source, 'utf8'), site);
    const count = d => readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(join(d, e.name)) : 1), 0);
    assert.equal(count(out), pagesSiteFiles.length);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

// Runs the build in a copy of the repository files it reads, with one change applied, and expects it to refuse.
const course = 'docs/diagrams/anatomical-construction-research/artist-tutorial';
const refuses = (change, expected) => {
  const repo = mkdtempSync(join(tmpdir(), 'pages-repo-'));
  try {
    const files = [...pagesSiteFiles.map(f => f.source), ...pagesLicensing.termsFiles, `${course}/licensing.build.mjs`, 'scripts/pages/pages-site.build.mjs', 'scripts/pages/pages-site.knowledge.mjs', 'scripts/pages/pages-site.logic.mjs'];
    for (const f of files) { mkdirSync(dirname(join(repo, f)), { recursive: true }); copyFileSync(f, join(repo, f)); }
    change(repo);
    const out = join(repo, '_site');
    const r = spawnSync(process.execPath, [join(repo, 'scripts/pages/pages-site.build.mjs'), out], { encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, expected);
    assert.equal(existsSync(out), false, 'no site is left to deploy');
  } finally { rmSync(repo, { recursive: true, force: true }); }
};
const edit = (repo, f, fn) => writeFileSync(join(repo, f), fn(readFileSync(join(repo, f), 'utf8')));

test('build refuses: a page not regenerated after the terms changed', () =>
  refuses(r => edit(r, `${course}/LICENSING.md`, t => t + '\nAmended.\n'), /artist-tutorial\/index\.html: embedded licensing terms do not match/));

test('build refuses: the copyright placeholder in LICENSE and in a page', () =>
  refuses(r => { edit(r, `${course}/LICENSE`, t => t.replace(/^Copyright \(c\) 2026 .*$/m, 'Copyright (c) 2026 [COPYRIGHT HOLDER TO BE CONFIRMED BY THE OWNER]')); edit(r, `${course}/body.html`, t => t.replace('MIT License', 'MIT License [COPYRIGHT HOLDER TO BE CONFIRMED BY THE OWNER]')); },
    /(?=[\s\S]*body\.html: contains "COPYRIGHT HOLDER)(?=[\s\S]*LICENSE: copyright line is a placeholder)/));

test('build refuses: a draft notice in LICENSING.md', () =>
  refuses(r => edit(r, `${course}/LICENSING.md`, t => t.replace('## Free to learn', '> **Draft, subject to legal review before publication.**\n\n## Free to learn')), /LICENSING\.md: contains "subject to legal review"/));

test('build refuses: a missing allowlisted file', () =>
  refuses(r => rmSync(join(r, 'docs/diagrams/anatomical-construction-research/gallery.html')), /missing source file .*gallery\.html/));

test('build refuses: an external resource in a published page', () =>
  refuses(r => edit(r, 'docs/diagrams/anatomical-construction-research/gallery.html', t => t.replace('</head>', '<script src="https://cdn.example/x.js"></script></head>')), /gallery\.html: loads "https:\/\/cdn\.example\/x\.js"/));
