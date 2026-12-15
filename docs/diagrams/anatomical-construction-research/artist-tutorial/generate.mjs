/* Build the self-contained, synchronized tutorial from existing lesson sources. */
import {readFileSync,writeFileSync} from 'node:fs';
import {withLicensingTerms} from './licensing.build.mjs';
const read=n=>readFileSync(new URL(n,import.meta.url),'utf8');
const lesson=n=>{const t=read(n+'/template.html'),css=t.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/:root\{/g,':host{').replace(/\bbody\{/g,'.lesson-shell{');const content=t.split('<body>')[1].split('<script>')[0];return '<style>'+css+read('diagram.build-style.css')+'</style><div class="lesson-shell">'+content+'</div>';};
const sources=['diagram.build.js','head/features.logic.js','head/features.results.js','head/face-contour.logic.js','head/head.logic.js','head/head.results.js','head/parameters.knowledge.js','head/profile.logic.js','body/proportions.logic.js','body/body.logic.js','body/limb-construction.logic.js','body/shoulder-construction.logic.js','body/arm-construction.logic.js','body/leg-construction.logic.js','body/neck-shoulder-construction.logic.js','body/body.results.js','body/catalog.knowledge.js','body/profile.logic.js','course.knowledge.js','course-route.logic.js','head/catalog.knowledge.js','head/head.build.js','body/body.build.js'].map(read).join('\n;\n');
const html=read('tutorial.template.html').replace('/*SOURCE*/',()=>sources+'\n;'+`const shared=HeadProfile.createStore();\nconst markup=${JSON.stringify({head:lesson('head'),body:lesson('body')})};\n`+read('tutorial.build.js'));
writeFileSync(new URL('index.html',import.meta.url),withLicensingTerms(html));
