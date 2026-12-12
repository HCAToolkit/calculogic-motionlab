# Licensing: artist construction course

> **Draft, subject to legal review before publication.** The copyright holder in `LICENSE` is a placeholder until the owner confirms it.

This applies only to this folder (`docs/diagrams/anatomical-construction-research/artist-tutorial/`). The rest of the MotionLab repository, including the tracking application and the spatial research gallery in the parent folder, is not covered and has no license yet.

## In short, for artists

**You may use the drawings and character files you make with this course however you like.** SVG drawings and JSON character profiles you export may be used, changed, reproduced and distributed, including in commercial work, without crediting MotionLab or the course. This permission covers whatever rights we hold in those exports.

You may also use the course itself, online or offline, and share links to it.

What you may not do without permission is republish the course's own teaching text, such as the step explanations, lesson objectives and practice prompts, as your own course or material.

## Implementation: MIT

The implementation is licensed under the MIT License (see [`LICENSE`](LICENSE)):

- all code: the logic, results, build, style and generator files, the templates' markup, and the tests;
- the reusable mathematical construction models, such as the head and body geometry, proportions and contours;
- the functional configuration the code runs on, such as parameter ranges (`head/parameters.knowledge.js`), control definitions, presets, layer sets, proxy maps and lesson structure (IDs, order, step ranges and control scopes);
- user-interface labels and messages that are part of the code.

## Instructional prose: all rights reserved

The original instructional prose is all rights reserved. It may be viewed and used as part of the course, but not republished, adapted or redistributed separately without permission. It is:

| File | Reserved material |
|---|---|
| `course.knowledge.js` | chapter and lesson titles, learning objectives and practice prompts |
| `head/catalog.knowledge.js` | construction step titles and explanations (`operations`), part labels (`parts`) and feature-study step titles and explanations (`featureSteps`) |
| `body/catalog.knowledge.js` | lesson step titles and explanations (`BodyCatalog`) |
| `tutorial.template.html`, `head/template.html`, `body/template.html` | instructional paragraphs and notes; the markup itself is MIT |
| `README.md` | the document's prose |

Each of those source files starts with a notice naming its reserved parts. Everything else in those files is under MIT.

Copyright protects this particular expression of the construction method, not the underlying ideas, methods or mathematical relationships. Anyone may use those.

## Educational illustrations

The course's diagrams are drawn at runtime by the code above; the folder holds no separate illustration files today. Original educational illustrations added to the course later (drawings, annotated figures or images) are all rights reserved unless their own notice says otherwise.

## Generated pages

`index.html`, `head.html` and `body.html` are generated from the sources above and combine both kinds of material. Each part keeps its own terms: the code in them is MIT, and the reserved prose stays reserved. The generators copy the source files and templates as they are, so the notices are carried into every generated page automatically, and a test checks that they are present.

## Contributions

- **Code contributions** are accepted under the MIT License.
- **Changes to the instructional prose** are accepted as suggestions. Text contributed by someone else is incorporated only with that person's explicit permission.

## Other

The MIT License and this document are not legal advice. Viewing and forking this public repository on GitHub is also governed by GitHub's terms of service.
