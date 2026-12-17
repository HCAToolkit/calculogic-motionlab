/* Assemble the site's landing page (index.html) from its directory knowledge and the course's own construction drawings.
 * Previews are rendered at build time by the course's figure modules, so the page stays static: no scripts, no requests.
 * Run directly to regenerate: node docs/diagrams/anatomical-construction-research/landing.build.mjs */
import {readFileSync,writeFileSync} from 'node:fs';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {landingIdentity,landingSections,landingAbout,landingRights} from './landing.knowledge.mjs';

const read=n=>readFileSync(new URL(n,import.meta.url),'utf8');
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

// The same geometry and figure sources the course pages are generated from; no UI or build code.
const courseSources=['diagram.build.js','head/features.logic.js','head/features.results.js','head/face-contour.logic.js','head/head.logic.js','head/head.results.js','head/parameters.knowledge.js','head/profile.logic.js','head/catalog.knowledge.js','body/proportions.logic.js','body/body.logic.js','body/construction/construction-candidate.results.js','body/body.results.js','body/construction/study-parameter.contracts.js','body/studies/shoulder-construction.knowledge.js','body/studies/arm-study.knowledge.js','body/studies/hip-construction.knowledge.js','body/studies/leg-study.knowledge.js','body/construction/planar-vector.logic.js','body/construction/construction-shape.logic.js','body/construction/construction-path.logic.js','body/operations/transition-operation.contracts.js','body/operations/transition-operation.logic.js','body/operations/transition-rails.logic.js','body/operations/transition-operations.knowledge.js','body/studies/neck-shoulder-study.knowledge.js','body/studies/pelvis-hip-study.knowledge.js','body/catalog.knowledge.js'].map(n=>'artist-tutorial/'+n);

/** Course previews at their default construction, as the lessons first show them. */
export function coursePreviews(){
  const ctx=vm.createContext({});vm.runInContext(courseSources.map(read).join('\n;\n'),ctx);
  const get=n=>vm.runInContext(n,ctx),Body=get('BodyFigures'),BodyGeometry=get('BodyGeometry'),Head=get('HeadFigures'),HeadGeometry=get('HeadGeometry'),HeadCatalog=get('HeadCatalog');
  const facial=HeadCatalog.layerSets.facial,layers=HeadCatalog.operations.map((_,i)=>facial.includes(i+1)),p=BodyGeometry.defaults;
  return {
    character:Body.render('combined',1,{head:true,face:true,ears:true,neck:true,contours:true,feet:true},p),
    head:Head.renderSvg({...HeadGeometry.defaults,step:24,layers,faceOnly:false,contourStations:false}),
    body:Body.render('proportions',4,{ruler:true,landmarks:true,head:true,skeleton:true,joints:true,neck:true,thorax:true,waist:true,pelvis:true,glutes:true,upper:true,forearm:true,thigh:true,calf:true,feet:true},p),
  };
}

// Inline drawings share one document, so each preview's ids (such as clip paths) are scoped to it.
const scopeIds=(svg,prefix)=>svg.replace(/\bid="([^"]+)"/g,`id="${prefix}-$1"`).replace(/url\(#([^)]+)\)/g,`url(#${prefix}-$1)`).replace(/href="#([^"]+)"/g,`href="#${prefix}-$1"`);
const previewMarkup=(preview,svgs)=>preview.course?`<div class="preview" role="img" aria-label="${esc(preview.alt)}">${scopeIds(svgs[preview.course],'preview-'+preview.course).replace(/<svg /,'<svg aria-hidden="true" focusable="false" ')}</div>`:`<div class="preview"><img src="figures/${esc(preview.figure)}.svg" alt="${esc(preview.alt)}" loading="lazy"></div>`;
const entryMarkup=(e,svgs)=>`<article class="entry${e.featured?' featured':''}" id="${esc(e.id)}">${previewMarkup(e.preview,svgs)}<div class="body"><p class="meta"><span class="kind">${esc(e.kind)}</span><span class="status${e.status==='Available'?'':' developing'}">${esc(e.status)}</span></p><h3>${esc(e.title)}</h3><p>${esc(e.description)}</p><ul class="tags">${e.tags.map(t=>`<li>${esc(t)}</li>`).join('')}</ul><a class="go" href="${esc(e.link.href)}"${e.link.external?' rel="noopener"':''}>${esc(e.link.label)}${e.link.external?' <span aria-hidden="true">↗</span>':' <span aria-hidden="true">→</span>'}</a></div></article>`;

export function buildLanding(svgs=coursePreviews()){
  const sections=landingSections.map(s=>`<section class="directory" aria-labelledby="${s.id}-title"><h2 id="${s.id}-title">${esc(s.title)}</h2><div class="entries">${s.entries.map(e=>entryMarkup(e,svgs)).join('')}</div></section>`).join('');
  const about=`<section class="about" aria-labelledby="about-title"><h2 id="about-title">${esc(landingAbout.title)}</h2>${landingAbout.paragraphs.map(p=>`<p>${esc(p)}</p>`).join('')}</section>`;
  const rights=`<p class="motto">${esc(landingRights.motto)}</p><p>${esc(landingRights.summary)} <a href="${esc(landingRights.terms.href)}">${esc(landingRights.terms.label)}</a>.</p><p class="scope">${esc(landingRights.scope)} ${esc(landingRights.previews)}</p>`;
  const id=landingIdentity;
  return read('landing.template.html').replace('<!--HEADER-->',()=>`<p class="presenter">${esc(id.presenter)} presents</p><h1>${esc(id.title)}</h1><p class="tagline">${esc(id.tagline)}</p><p class="creator">Created by ${esc(id.creator)}</p>`).replace('<!--DIRECTORY-->',()=>sections+about).replace('<!--RIGHTS-->',()=>rights+`<p class="signature">${esc(id.presenter)} · ${esc(id.title)} · ${esc(id.creator)}</p>`);
}

if(process.argv[1]===fileURLToPath(import.meta.url))writeFileSync(new URL('index.html',import.meta.url),buildLanding());
