/* What the site's landing page says: identity, the exploration directory and the licensing summary.
 * The page is a directory, not a link list: each entry says what visitors can try, what they can learn,
 * what kind of work it is and its current status. Descriptions state current capabilities only.
 * Links are relative to the site root, so they work under the GitHub Pages base path, offline and on a future custom domain. */

export const landingIdentity = {
  presenter: 'HCAToolkit',
  title: 'Calculogic MotionLab',
  tagline: 'Exploring the relationships between geometry, anatomy, artistic construction and motion.',
  creator: 'Yuri Bara',
};

/** Previews reuse existing construction drawings: `course` renders the course's own figures at build time; `figure` shows a published research figure. */
export const landingSections = [
  {
    id: 'laboratories',
    title: 'Interactive laboratories',
    entries: [
      {
        id: 'artist-laboratory', featured: true, kind: 'Interactive laboratory', status: 'Available',
        title: 'Artist Construction Laboratory',
        description: 'Build and customize characters while exploring the geometric relationships behind their forms. Learn how simple shapes, proportions, anatomical references and contours come together through interactive, step-by-step lessons.',
        tags: ['Guided lessons', 'Character customization', 'SVG and JSON export'],
        link: { href: 'artist-tutorial/index.html', label: 'Explore the complete course' },
        preview: { course: 'character', alt: 'A complete character outline built in the course: head, features, torso, arms and legs.' },
      },
      {
        id: 'head-laboratory', kind: 'Interactive laboratory', status: 'Available',
        title: 'Head & Facial Construction',
        description: 'Experiment with cranial geometry, facial proportions, face shapes and individual features. Adjust eyes, noses, mouths, ears and jawlines to explore different character designs.',
        tags: ['Geometric guides', 'Facial features', 'Shape and proportion studies'],
        link: { href: 'artist-tutorial/head.html', label: 'Open head laboratory' },
        preview: { course: 'head', alt: 'Front-view head construction: cranial circle, facial guides and features.' },
      },
      {
        id: 'body-laboratory', kind: 'Interactive laboratory', status: 'Available',
        title: 'Body & Limb Construction',
        description: 'Explore whole-body proportions, skeletal references, regional masses and connecting contours. Compare naturalistic, stylized and developmental proportions while customizing individual body regions.',
        tags: ['Head-unit proportions', 'Torso and pelvis', 'Arms and legs'],
        link: { href: 'artist-tutorial/body.html', label: 'Open body laboratory' },
        preview: { course: 'body', alt: 'Whole-figure proportions on a head-unit ruler, with joints and regional masses.' },
      },
    ],
  },
  {
    id: 'research',
    title: 'Research & development',
    entries: [
      {
        id: 'research-gallery', kind: 'Research study', status: 'Available',
        title: 'Spatial Construction Research Gallery',
        description: 'Explore illustrated geometric experiments investigating how forms occupy space, rotate, overlap and relate to one another. See how these relationships might support drawing, character construction and computational anatomical reasoning.',
        tags: ['Illustrated research', 'Local axes', 'Projection', 'Articulation'],
        link: { href: 'gallery.html', label: 'Explore research gallery' },
        preview: { figure: 'articulated-local-frames', alt: 'Research figure: articulated local frames.' },
      },
      {
        id: 'motion-capture', kind: 'Separate application', status: 'In development',
        title: 'Motion Perception & Capture',
        description: 'Explore the development of an experimental motion capture system for VTubing, including landmark perception, hand anatomy, finger-pose solving, motion analysis and avatar retargeting. This is a separate application that requires local setup; it is not part of the hosted interactive course.',
        tags: ['Separate application', 'Local setup required'],
        link: { href: 'https://github.com/HCAToolkit/calculogic-motionlab', label: 'View project repository', external: true },
        preview: { figure: 'hand-occlusion', alt: 'Research figure: hand identity through partial occlusion.' },
      },
    ],
  },
];

export const landingAbout = {
  title: 'About this research',
  paragraphs: [
    'The artist laboratories and the motion research start from the same question: how simple geometric forms, proportions and attachments describe a body. The laboratories make those relationships visible and adjustable for drawing. The motion research explores whether the same relationships can help interpret and retarget tracked movement.',
    'Each is useful on its own. Artists need no camera, tracking or motion capture to use the laboratories, and the capture application does not depend on the course.',
  ],
};

/** Accurate to the course licensing (artist-tutorial/LICENSING.md): its terms cover the course folder only. */
export const landingRights = {
  motto: 'Free to explore. Free to create.',
  summary: 'Drawings and character files you make in the artist laboratories may be used, changed and shared, including in commercial work, without credit.',
  terms: { href: 'artist-tutorial/index.html#licensing-terms', label: 'Course licensing terms' },
  scope: 'The course is © 2026 Yuri Bara (HCAToolkit), and its implementation is MIT-licensed. The research gallery, the rest of this page and the motion capture application are not covered by those terms and have no license yet.',
  // The laboratory previews are drawings the course generates, so they keep the course's free-use permissions here.
  previews: 'The three laboratory previews on this page are construction drawings generated by the course, and they keep the free-use permissions of the course terms.',
};
