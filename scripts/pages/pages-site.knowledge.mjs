/* What the GitHub Pages site publishes, and what its licensing gate requires.
 * This is the only place that decides the site's contents: the build copies these files and nothing else.
 * Paths: `source` is relative to the repository root; `site` is the path under the Pages base URL.
 * The research folder keeps its own layout on the site, so the course's relative links (such as ../gallery.html) work unchanged online and offline. */

const research = 'docs/diagrams/anatomical-construction-research';
const course = `${research}/artist-tutorial`;

const figures = [
  'articulated-local-frames', 'artists', 'assets', 'composite-anatomy', 'contact-calibration', 'evidence',
  'facial-thirds-and-eye-midpoint', 'hand-occlusion', 'internal-axes-and-surface-centerlines', 'nose-philtrum-projection',
  'ownership', 'profile-comparison', 'proportional-construction', 'proportional-retargeting', 'semantic',
  'silhouette-studies', 'supplement', 'surface-mapping',
];

/** Published files: generated pages and static SVG figures only. The landing page is the site root. No sources, tests, app code or repository files. */
export const pagesSiteFiles = [
  { source: `${research}/index.html`, site: 'index.html' },
  { source: `${course}/index.html`, site: 'artist-tutorial/index.html' },
  { source: `${course}/head.html`, site: 'artist-tutorial/head.html' },
  { source: `${course}/body.html`, site: 'artist-tutorial/body.html' },
  { source: `${research}/gallery.html`, site: 'gallery.html' },
  ...figures.map(name => ({ source: `${research}/figures/${name}.svg`, site: `figures/${name}.svg` })),
];

/** Licensing gate: published pages that must carry the course terms, and the files those terms come from. */
export const pagesLicensing = {
  termsFiles: [`${course}/LICENSE`, `${course}/LICENSING.md`],
  licensedPages: ['artist-tutorial/index.html', 'artist-tutorial/head.html', 'artist-tutorial/body.html'],
  /** Text that must never be published: the copyright placeholder and draft notices. Matched case-insensitively. */
  forbiddenText: ['COPYRIGHT HOLDER TO BE CONFIRMED', 'TO BE CONFIRMED BY THE OWNER', 'subject to legal review', 'Draft, subject to'],
};
