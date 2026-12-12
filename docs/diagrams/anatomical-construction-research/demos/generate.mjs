/* Generate static SVG sources and an offline HTML gallery from the research renderers.
 * No dependency on MotionLab production code or on a network. */
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'..');
const scripts=['geometry.logic.js','figures.results.js','catalog.knowledge.js'];
const code=scripts.map(n=>readFileSync(resolve(here,n),'utf8')).join('\n;\n');
const context=vm.createContext({});vm.runInContext(code,context);
const catalog=vm.runInContext('ResearchCatalog',context),figures=vm.runInContext('ResearchFigures',context);
mkdirSync(resolve(root,'figures'),{recursive:true});
for(const item of catalog){let s=Object.fromEntries(item.controls.map(c=>[c.key,c.value]));if(item.renderer==='form'){s.yaw=35;s.pitch=-15;s.reference=true;}if(item.renderer==='silhouette'){s.yaw=35;s.pitch=-25;}const markup=item.flow?figures.flows[item.renderer]():figures.diagrams[item.renderer](s);writeFileSync(resolve(root,'figures',item.id+'.svg'),markup+'\n');}
const css=readFileSync(resolve(here,'gallery.build-style.css'),'utf8');const ui=readFileSync(resolve(here,'gallery.build.js'),'utf8');
const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MotionLab | Anatomical construction research</title><style>${css}</style></head><body><header><div class="kicker">Calculogic MotionLab · research companion</div><h1>Anatomical construction &amp; supplementary reasoning</h1><p>Interactive studies of proportional geometry, local coordinate frames, projection, contact calibration, retargeting and artistic construction. These figures preserve candidate relationships from the December 11, 2026 design discussion.</p><p class="notice"><strong>Research only.</strong> All data is synthetic. These examples do not run Holistic, import a model, capture a camera or change live tracking. The goal is to test and selectively supplement what works, not replace established technology.</p><nav id="contents" class="contents" aria-label="Figure index"></nav></header><main id="gallery"></main><footer>Offline research gallery · static SVGs and source renderers are included in the companion folder. No network or camera access. Values are illustrative unless explicitly identified as exact geometric relationships.</footer><script>${code}\n;\n${ui}</script></body></html>`;
writeFileSync(resolve(root,'gallery.html'),html);console.log(`Generated ${catalog.length} SVGs and gallery.html`);
