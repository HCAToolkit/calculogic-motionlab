# Licensing: artist construction course

## Free to learn. Free to create.

The Calculogic MotionLab artist construction course is designed to help artists explore, understand and apply mathematical approaches to character construction.

You may freely use, modify, reproduce and distribute your customized constructions, generated drawings and exported character files, including commercially, without attribution, to the extent that the copyright holder controls the relevant rights.

The course's implementation is available under the MIT License. Rights in original copyrightable instructional prose and separately authored educational illustrations are reserved unless otherwise stated.

These terms do not restrict the underlying mathematical relationships, construction methods, independent artistic interpretations, fair use or other rights provided by law.

## Copyright holder and scope

Copyright (c) 2026 Yuri Bara (HCAToolkit). Calculogic MotionLab is the project's name and HCAToolkit is the organization that hosts the repository; neither is a separate rights holder.

These terms apply only to this folder (`docs/diagrams/anatomical-construction-research/artist-tutorial/`). The rest of the MotionLab repository, including the tracking application and the spatial research gallery in the parent folder, is not covered and has no license yet.

## In short, for artists

**You may use the drawings and character files you make with this course however you like.** The construction drawings the course generates, the SVG drawings you export and your JSON character profiles may be used, changed, drawn over, reproduced and distributed, including in commercial work, without crediting MotionLab, HCAToolkit or the course. This permission covers the rights the copyright holder holds in them. These terms do not claim ownership of your own additions.

You may also use the course itself, online or offline, and share links to it.

What you may not do without permission is republish the course's own teaching text, such as the step explanations, lesson objectives and practice prompts, as your own course or material.

## Implementation: MIT

The implementation is licensed under the MIT License (see [`LICENSE`](LICENSE)):

- all code: the logic, results, build, style and generator files, the templates' markup, and the tests;
- the reusable mathematical construction models, such as the head and body geometry, proportions and contours;
- the functional configuration the code runs on, such as parameter ranges (`head/parameters.knowledge.js`), control definitions, presets, layer sets, proxy maps and lesson structure (IDs, order, step ranges and control scopes);
- user-interface labels and messages that are part of the code.

## Instructional prose: all rights reserved

The original instructional prose is all rights reserved, to the extent that it is protected by copyright and the copyright holder holds those rights. It may be viewed and used as part of the course, but not republished, adapted or redistributed separately without permission. It is:

| File | Reserved material |
|---|---|
| `course.knowledge.js` | chapter and lesson titles, learning objectives and practice prompts |
| `head/catalog.knowledge.js` | construction step titles and explanations (`operations`), part labels (`parts`) and feature-study step titles and explanations (`featureSteps`) |
| `body/catalog.knowledge.js` | lesson step titles and explanations (`BodyCatalog`) |
| `tutorial.template.html`, `head/template.html`, `body/template.html` | instructional paragraphs and notes; the markup itself is MIT |
| `README.md` | the document's prose |

Each of those source files starts with a notice naming its reserved parts. Everything else in those files is under MIT.

Copyright protects this particular expression of the construction method, not the underlying ideas, methods or mathematical relationships. Anyone may use those, and may draw their own interpretations of them. Nothing here limits fair use, fair dealing or any other use the law allows without permission.

## Construction drawings and illustrations

| Material | Terms |
|---|---|
| Construction drawings the course generates from its geometry, at any step or setting | Free to use, including commercially, without credit |
| Customized character drawings and exported SVG or JSON files | Free to use, including commercially, without credit |
| The code that draws them (the SVG rendering implementation) | MIT |
| Original hand-drawn illustrations | All rights reserved, to the extent protected by copyright |
| Separately authored educational diagrams and annotations | All rights reserved unless their own notice says otherwise |
| A lesson as presented, with its teaching text | The instructional prose is reserved; the implementation is MIT |

The `reference-drawings/` folder holds the owner's own construction drawings and sketchbook photographs. They are original hand-drawn illustrations, covered by the row above, and are not published on the course site. Every drawing the course itself displays is generated by the code.

## Generated pages

`index.html`, `head.html` and `body.html` are generated from the sources above and combine both kinds of material. Each part keeps its own terms: the code in them is MIT, and the reserved prose stays reserved. The generators copy the source files and templates as they are, so the notices are carried into every generated page automatically. Each generated page also includes the complete text of `LICENSE` and of this document at its end, read from those files when the page is generated, so a downloaded copy keeps its terms offline. A test checks both.

## Contributions

- **Code contributions** are accepted under the MIT License.
- **Changes to the instructional prose** are accepted as suggestions. Text contributed by someone else is incorporated only with that person's explicit permission.

## Other

Where these terms grant or reserve rights, they do so only to the extent that the copyright holder holds those rights. The MIT License and this document are not legal advice. Viewing and forking this public repository on GitHub is also governed by GitHub's terms of service.
