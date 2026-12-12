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

test('output directory contract: decisions, and protected paths are never inspected', () => {
  const repo = '/w/repo';
  const check = (out, facts = { exists: false }) => { let inspected = false; const r = findOutputDirectoryProblems({ out, repo, inspect: () => { inspected = true; return { isDirectory: true, isEmpty: true, ...facts }; } }); return { ...r, inspected }; };
  assert.deepEqual(check('/w/repo/_site'), { problems: [], reserved: true, inspected: false }, '_site is reserved: no ownership inference');
  assert.deepEqual(check('/tmp/site'), { problems: [], reserved: false, inspected: true });
  assert.deepEqual(check('/tmp/empty', { exists: true, isEmpty: true }).problems, []);
  for (const protectedPath of ['/w/repo', '/w', '/', '/w/repo/docs', '/w/repo/_site/nested', '/w/repo/scripts/pages']) {
    const r = check(protectedPath);
    assert.equal(r.problems.length, 1, protectedPath);
    assert.equal(r.inspected, false, `${protectedPath} is refused from its path alone`);
  }
  assert.deepEqual(check('/w/repo-other').problems, [], 'a sibling whose name starts with the repository name is outside it');
  assert.match(check('/tmp/mine', { exists: true, isEmpty: false }).problems[0], /not empty/);
  assert.match(check('/tmp/earlier-build', { exists: true, isEmpty: false }).problems[0], /not empty/, 'an earlier external build is not trusted: file names do not establish ownership');
  assert.match(check('/tmp/file', { exists: true, isDirectory: false }).problems[0], /not a directory/);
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

test('rejected destinations are left untouched: repository, its parent, source folders, symlinks, non-empty folders (even with allowlisted names), a file', () => {
  const b = sandbox();
  try {
    mkdirSync(join(b.root, 'foreign')); writeFileSync(join(b.root, 'foreign', 'notes.txt'), 'mine'); writeFileSync(join(b.root, 'foreign', 'gallery.html'), 'mine too');
    // Only allowlisted names, but not the builder's files: must be preserved.
    mkdirSync(join(b.root, 'unrelated', 'artist-tutorial'), { recursive: true }); writeFileSync(join(b.root, 'unrelated', 'gallery.html'), 'my own gallery'); writeFileSync(join(b.root, 'unrelated', 'artist-tutorial', 'index.html'), 'my own index');
    symlinkSync(join(b.root, 'nowhere'), join(b.root, 'dangling'));
    mkdirSync(join(b.repo, 'truly-empty'));
    writeFileSync(join(b.root, 'a-file'), 'plain file');
    symlinkSync(join(b.repo, 'docs'), join(b.root, 'link-to-docs'));
    const before = b.snapshot(b.root);
    for (const dest of [b.repo, '.', b.root, join(b.repo, 'docs'), join(b.repo, 'scripts', 'pages'), join(b.repo, 'docs', 'diagrams', 'anatomical-construction-research'), join(b.root, 'link-to-docs'), join(b.root, 'foreign'), join(b.root, 'unrelated'), join(b.root, 'dangling'), join(b.repo, 'truly-empty'), join(b.root, 'a-file')]) {
      const r = b.run(dest);
      assert.equal(r.status, 1, `${dest}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /output (directory|path)/, dest);
    }
    assert.deepEqual(b.snapshot(b.root), before, 'no file was written, changed or deleted');
    assert.deepEqual(readdirSync(join(b.repo, 'truly-empty')), [], 'an empty folder inside the repository is not used');
  } finally { b.done(); }
});

test('accepted destinations: a new folder, an empty folder, and the reserved _site (rebuilt in place)', () => {
  const b = sandbox();
  try {
    assert.equal(b.run(join(b.root, 'site')).status, 0);
    assert.equal(b.run(join(b.root, 'site')).status, 1, 'an earlier external build is not empty, so it is refused rather than inferred to be ours');
    mkdirSync(join(b.root, 'empty'));
    assert.equal(b.run(join(b.root, 'empty')).status, 0);
    assert.equal(b.run('_site').status, 0);
    writeFileSync(join(b.repo, '_site', 'stray.txt'), 'left in the reserved folder');
    assert.equal(b.run('_site').status, 0, '_site is reserved: it is cleared and rebuilt');
    assert.equal(existsSync(join(b.repo, '_site', 'stray.txt')), false);
    assert.equal(readFileSync(join(b.repo, 'keep.txt'), 'utf8'), 'repository file');
  } finally { b.done(); }
});

test('a failed build leaves no site: a new folder is removed, an empty folder is emptied, _site is removed even for a missing source', () => {
  const b = sandbox();
  try {
    assert.equal(b.run('_site').status, 0);
    edit(b.repo, `${course}/LICENSING.md`, t => t + '\nAmended.\n');
    mkdirSync(join(b.root, 'empty'));
    assert.equal(b.run(join(b.root, 'empty')).status, 1);
    assert.deepEqual(readdirSync(join(b.root, 'empty')), []);
    assert.equal(b.run(join(b.root, 'new')).status, 1);
    assert.equal(existsSync(join(b.root, 'new')), false);
    assert.equal(b.run('_site').status, 1);
    assert.equal(existsSync(join(b.repo, '_site')), false, 'the earlier site is not left behind after a failed check');
    edit(b.repo, `${course}/LICENSING.md`, t => t.replace('\nAmended.\n', ''));
    assert.equal(b.run('_site').status, 0);
    rmSync(join(b.repo, 'docs/diagrams/anatomical-construction-research/gallery.html'));
    const r = b.run('_site');
    assert.equal(r.status, 1); assert.match(r.stderr, /missing source file/);
    assert.equal(existsSync(join(b.repo, '_site')), false, 'the earlier site is not left behind after a missing source');
  } finally { b.done(); }
});
