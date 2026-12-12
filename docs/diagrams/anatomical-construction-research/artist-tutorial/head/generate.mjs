import {readFileSync,writeFileSync} from 'node:fs';
import {withLicensingTerms} from '../licensing.build.mjs';
const read=n=>readFileSync(new URL(n,import.meta.url),'utf8');
writeFileSync(new URL('../head.html',import.meta.url),withLicensingTerms(read('template.html').replace('</style>',()=>read('../diagram.build-style.css')+'</style>').replace('/*SOURCE*/',()=>['../diagram.build.js','features.logic.js','features.results.js','face-contour.logic.js','head.logic.js','head.results.js','parameters.knowledge.js','profile.logic.js','catalog.knowledge.js','head.build.js'].map(read).join('\n;\n')+'\n;mountHeadLesson();')));
