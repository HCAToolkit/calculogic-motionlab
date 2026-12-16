/* Produce the offline lesson from its geometry, renderers, catalog and UI. */
import {readFileSync,writeFileSync} from 'node:fs';
import {withLicensingTerms} from '../licensing.build.mjs';
const read=n=>readFileSync(new URL(n,import.meta.url),'utf8');
const scripts=['../diagram.build.js','../head/features.logic.js','../head/features.results.js','../head/face-contour.logic.js','../head/head.logic.js','../head/head.results.js','../head/parameters.knowledge.js','../head/profile.logic.js','proportions.logic.js','body.logic.js','planar-vector.logic.js','construction-shape.logic.js','resolution-cache.logic.js','construction-path.logic.js','limb-construction.logic.js','shoulder-construction.logic.js','arm-construction.logic.js','leg-construction.logic.js','neck-shoulder-construction.logic.js','body.results.js','catalog.knowledge.js','profile.logic.js','body.build.js'];
writeFileSync(new URL('../body.html',import.meta.url),withLicensingTerms(read('template.html').replace('</style>',()=>read('../diagram.build-style.css')+'</style>').replace('/*SOURCE*/',()=>scripts.map(read).join('\n;\n')+'\n;mountBodyLesson();')));
