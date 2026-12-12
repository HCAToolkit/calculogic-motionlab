/* Run: node --test scripts/pages/pages-site.test.mjs (from the repository root). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, lstatSync, readlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pagesLicensing, pagesSiteFiles } from './pages-site.knowledge.mjs';
import { findBrokenRelativeLinks, findExternalRequests, findForbiddenText, findMissingCopyrightHolder, findOutputDirectoryProblems, findTermsMismatch } from './pages-site.logic.mjs';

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
  assert.match(findMissingCopyrightHolder('LICENSE', 'MIT License\n\nCopyright (c) 2026\n')[0], /names no holder/);
  assert.match(findMissingCopyrightHolder('LICENSE', 'MIT License\n\nCopyright (c) 2026    \t\n')[0], /names no holder/);
  assert.match(findMissingCopyrightHolder('LICENSE', 'MIT License\n\nCopyright (c) 2026 \n')[0], /names no holder/);
});

test('embedded terms: must match current terms exactly, once, as the last content of the body', () => {
  assert.deepEqual(findTermsMismatch('p', page(''), terms), []);
  assert.match(findTermsMismatch('p', page('').replace('TERMS', 'OLD TERMS'), terms)[0], /do not match/);
  assert.match(findTermsMismatch('p', page(terms), terms)[0], /2 times/);
  assert.deepEqual(findTermsMismatch('p', page('') + '\n', terms), []);
  assert.deepEqual(findTermsMismatch('p', `<body><script>x</script>${terms}\n</body>\n</html>\n`, terms), []);
  assert.match(findTermsMismatch('p', `<body>${terms}<script>x</script></body>`, terms)[0], /not at the end of the page body/);
  assert.match(findTermsMismatch('p', `<body><script>x</script>${terms}<footer>more</footer></body></html>`, terms)[0], /not at the end/);
  assert.match(findTermsMismatch('p', `<body><script>x</script>${terms}</body></html><p>after</p>`, terms)[0], /not at the end/);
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

test('output directory contract: decisions', () => {
  const sitePaths = new Set(['gallery.html', 'artist-tutorial/index.html']), repo = '/w/repo';
  const check = (out, existing = null, outIsDirectory = true) => findOutputDirectoryProblems({ out, repo, existing, outIsDirectory, sitePaths });
  assert.deepEqual(check('/w/repo/_site'), []);
  assert.deepEqual(check('/tmp/site'), []);
  assert.deepEqual(check('/tmp/empty', []), []);
  assert.deepEqual(check('/tmp/previous', ['gallery.html', 'artist-tutorial/index.html']), []);
  assert.match(check('/w/repo')[0], /is the repository or contains it/);
  assert.match(check('/w')[0], /contains it/);
  assert.match(check('/')[0], /contains it/);
  assert.match(check('/w/repo/docs')[0], /inside the repository/);
  assert.match(check('/w/repo/_site/nested')[0], /inside the repository/);
  assert.deepEqual(check('/w/repo-other'), [], 'a sibling whose name starts with the repository name is outside it');
  assert.match(check('/tmp/mine', ['notes.txt', 'gallery.html'])[0], /did not create \(notes\.txt\)/);
  assert.match(check('/tmp/file', [], false)[0], /not a directory/);
});

// Runs the real build script from a copy of the repository files it reads, against a chosen destination.
const sandbox = () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-out-')), repo = join(root, 'repo');
  for (const f of [...pagesSiteFiles.map(f => f.source), ...pagesLicensing.termsFiles, `${course}/licensing.build.mjs`, 'scripts/pages/pages-site.build.mjs', 'scripts/pages/pages-site.knowledge.mjs', 'scripts/pages/pages-site.logic.mjs']) { mkdirSync(dirname(join(repo, f)), { recursive: true }); copyFileSync(f, join(repo, f)); }
  writeFileSync(join(repo, 'keep.txt'), 'repository file');
  const run = dest => spawnSync(process.execPath, [join(repo, 'scripts/pages/pages-site.build.mjs'), dest], { cwd: repo, encoding: 'utf8' });
  const snapshot = dir => { const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]); return Object.fromEntries(walk(dir).map(f => [f, lstatSync(f).isSymbolicLink() ? 'symlink -> ' + readlinkSync(f) : readFileSync(f, 'utf8')])); };
  return { root, repo, run, snapshot, done: () => rmSync(root, { recursive: true, force: true }) };
};

test('rejected destinations are left untouched: repository, its parent, a source folder, a symlink into it, a foreign folder, a file', () => {
  const b = sandbox();
  try {
    mkdirSync(join(b.root, 'foreign')); writeFileSync(join(b.root, 'foreign', 'notes.txt'), 'mine'); writeFileSync(join(b.root, 'foreign', 'gallery.html'), 'mine too');
    writeFileSync(join(b.root, 'a-file'), 'plain file');
    symlinkSync(join(b.repo, 'docs'), join(b.root, 'link-to-docs'));
    const before = b.snapshot(b.root);
    for (const dest of [b.repo, '.', b.root, join(b.repo, 'docs'), join(b.repo, 'scripts', 'pages'), join(b.repo, 'docs', 'diagrams', 'anatomical-construction-research'), join(b.root, 'link-to-docs'), join(b.root, 'foreign'), join(b.root, 'a-file')]) {
      const r = b.run(dest);
      assert.equal(r.status, 1, `${dest}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /output (directory|path)/, dest);
    }
    assert.deepEqual(b.snapshot(b.root), before, 'no file was written, changed or deleted');
  } finally { b.done(); }
});

test('accepted destinations: new folder, repository _site, an earlier build, an empty folder', () => {
  const b = sandbox();
  try {
    for (const dest of [join(b.root, 'site'), '_site']) {
      assert.equal(b.run(dest).status, 0, dest);
      assert.equal(b.run(dest).status, 0, `${dest} again (rebuilding its own output)`);
    }
    mkdirSync(join(b.root, 'empty'));
    assert.equal(b.run(join(b.root, 'empty')).status, 0);
    assert.equal(readFileSync(join(b.repo, 'keep.txt'), 'utf8'), 'repository file');
  } finally { b.done(); }
});

test('a failed build removes only what it wrote: an empty folder it was given stays, a new folder goes', () => {
  const b = sandbox();
  try {
    edit(b.repo, `${course}/LICENSING.md`, t => t + '\nAmended.\n');
    mkdirSync(join(b.root, 'empty'));
    assert.equal(b.run(join(b.root, 'empty')).status, 1);
    assert.deepEqual(readdirSync(join(b.root, 'empty')), []);
    assert.equal(b.run(join(b.root, 'new')).status, 1);
    assert.equal(existsSync(join(b.root, 'new')), false);
  } finally { b.done(); }
});
