/* Checks on the assembled Pages site. Pure functions over file contents: each returns a list of findings, empty when the check passes. */

/** The copyright placeholder or a draft notice anywhere in a published or source terms file. */
export const findForbiddenText = (files, forbiddenText) => {
  const findings = [];
  for (const [path, text] of Object.entries(files))
    for (const marker of forbiddenText)
      if (text.toLowerCase().includes(marker.toLowerCase())) findings.push(`${path}: contains "${marker}"`);
  return findings;
};

/** LICENSE names a real copyright holder: a "Copyright (c) <year> <holder>" line whose trimmed holder is not empty and not a bracketed placeholder. */
export const findMissingCopyrightHolder = (path, licenseText) => {
  const line = licenseText.split('\n').find(l => /^Copyright \(c\) \d{4}\b/.test(l));
  if (!line) return [`${path}: no "Copyright (c) <year> <holder>" line`];
  const holder = line.replace(/^Copyright \(c\) \d{4}/, '').trim();
  if (!holder) return [`${path}: copyright line names no holder`];
  if (/[\[\]]/.test(holder)) return [`${path}: copyright line is a placeholder: ${line.trim()}`];
  return [];
};

/** A licensed page embeds exactly the current terms, once, as the last content of its body (stale HTML that was not regenerated fails). */
export const findTermsMismatch = (path, html, expectedTermsMarkup) => {
  const count = html.split(expectedTermsMarkup).length - 1;
  if (count === 0) return [`${path}: embedded licensing terms do not match the current LICENSE and LICENSING.md (regenerate the page)`];
  if (count > 1) return [`${path}: licensing terms embedded ${count} times`];
  const after = html.slice(html.indexOf(expectedTermsMarkup) + expectedTermsMarkup.length);
  if (!/^\s*<\/body>\s*(?:<\/html>\s*)?$/i.test(after)) return [`${path}: licensing terms are not at the end of the page body`];
  return [];
};

const external = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const attributeRefs = html => [...html.matchAll(/\s((?:xlink:)?href|src)\s*=\s*(["'])([^"']*)\2/gi)].map(m => ({ attr: m[1].toLowerCase().replace('xlink:', ''), value: m[3], tag: html.slice(html.lastIndexOf('<', m.index), m.index) }));

/** Relative links and resources resolve to published files, so the site works under any base path and offline. */
export const findBrokenRelativeLinks = (sitePath, html, publishedPaths) => {
  const findings = [], dir = sitePath.split('/').slice(0, -1);
  for (const { value } of attributeRefs(html)) {
    const target = value.split('#')[0].split('?')[0];
    if (!target || external.test(target)) continue;
    if (target.startsWith('/')) { findings.push(`${sitePath}: root-relative link "${value}" breaks under the Pages base path`); continue; }
    const parts = [...dir];
    for (const seg of target.split('/')) { if (seg === '..') { if (!parts.length) { parts.push('\0'); break; } parts.pop(); } else if (seg !== '.' && seg !== '') parts.push(seg); }
    const resolved = parts.join('/');
    if (parts.includes('\0') || !publishedPaths.has(resolved)) findings.push(`${sitePath}: relative link "${value}" does not resolve to a published file`);
  }
  return findings;
};

/** Bounded static check for resources loaded from another origin: src attributes, href on <link>, <use> and <image>, CSS @import and url().
 * It does not analyse scripts (fetch(), dynamically created elements) or every attribute form (srcset); browser verification covers those. Ordinary links (<a href>) are allowed. */
export const findExternalRequests = (sitePath, text) => {
  const findings = [];
  for (const { attr, value, tag } of attributeRefs(text)) {
    if (!external.test(value) || /^(data|blob|javascript|mailto):/i.test(value)) continue;
    // href on <a> and <area> is a link the visitor follows; on <link>, <use> or <image> it is a resource the page loads.
    if (attr === 'href' && !/^<(link|use|image)\b/i.test(tag)) continue;
    findings.push(`${sitePath}: loads "${value}" from another origin`);
  }
  for (const m of text.matchAll(/@import\s+(?:url\()?\s*["']?(https?:|\/\/)[^"')\s;]*/gi)) findings.push(`${sitePath}: CSS import from another origin: ${m[0]}`);
  for (const m of text.matchAll(/url\(\s*["']?(?:https?:|\/\/)[^"')\s]*/gi)) findings.push(`${sitePath}: CSS url() from another origin: ${m[0]}`);
  return findings;
};

/** Output directory contract: the builder writes to, and deletes from, only a directory it owns.
 * `out` and `repo` are real (symlink-resolved) absolute paths using '/' separators; `existing` is null when `out` does not exist,
 * otherwise the relative paths of everything under it (files, plus symlinks and other non-directories); `outIsDirectory` is false for an existing non-directory.
 * Allowed: a new directory outside the repository, an existing empty one, an earlier build's output (only allowlisted site files), and inside the repository only `<repo>/_site`. */
export const findOutputDirectoryProblems = ({ out, repo, existing, outIsDirectory = true, sitePaths }) => {
  const within = (child, parent) => child === parent || child.startsWith(parent.endsWith('/') ? parent : parent + '/');
  if (within(repo, out)) return [`output directory ${out} is the repository or contains it`];
  if (within(out, repo) && out !== `${repo}/_site`) return [`output directory ${out} is inside the repository; only ${repo}/_site is allowed there`];
  if (existing === null) return [];
  if (!outIsDirectory) return [`output path ${out} exists and is not a directory`];
  const foreign = existing.filter(p => !sitePaths.has(p));
  if (foreign.length) return [`output directory ${out} holds files the builder did not create (${foreign.slice(0, 3).join(', ')}${foreign.length > 3 ? ', …' : ''}); choose a new or empty directory`];
  return [];
};
