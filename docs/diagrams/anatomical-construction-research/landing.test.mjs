import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {landingIdentity,landingSections,landingRights} from './landing.knowledge.mjs';
import {buildLanding} from './landing.build.mjs';
import {pagesSiteFiles} from '../../../scripts/pages/pages-site.knowledge.mjs';
import {findBrokenRelativeLinks,findExternalRequests} from '../../../scripts/pages/pages-site.logic.mjs';

const html=buildLanding(),published=pagesSiteFiles.map(f=>f.site),entries=landingSections.flatMap(s=>s.entries);

test('the committed landing page is current',()=>{assert.equal(readFileSync(new URL('index.html',import.meta.url),'utf8'),html);});
test('the landing page is published at the site root',()=>{assert.ok(published.includes('index.html'));});
test('every directory entry says what it is, its status, what to try and where to go',()=>{for(const e of entries){for(const k of ['title','kind','status','description'])assert.ok(e[k],`${e.id}.${k}`);assert.ok(e.tags.length);assert.ok(e.link.href&&e.link.label);assert.ok(e.preview.alt);assert.ok(['Interactive laboratory','Research study','Separate application'].includes(e.kind),e.kind);assert.ok(['Available','In development'].includes(e.status),e.status);assert.ok(html.includes(`id="${e.id}"`));}});
test('in-site links and preview figures resolve to published files; only the repository link leaves the site',()=>{assert.deepEqual(findBrokenRelativeLinks('index.html',html,new Set(published)),[]);assert.deepEqual(findExternalRequests('index.html',html),[]);for(const e of entries){if(e.link.external)assert.match(e.link.href,/^https:\/\/github\.com\/HCAToolkit\//);else assert.ok(published.includes(e.link.href),e.link.href);if(e.preview.figure)assert.ok(published.includes(`figures/${e.preview.figure}.svg`));}assert.ok(published.includes(landingRights.terms.href.split('#')[0]));});
test('the motion capture entry is marked in development and as a separate application',()=>{const m=entries.find(e=>e.id==='motion-capture');assert.equal(m.status,'In development');assert.equal(m.kind,'Separate application');assert.match(m.description,/separate application that requires local setup/);});
test('identity, creator credit and licensing scope appear on the page',()=>{for(const t of [`${landingIdentity.presenter} presents`,landingIdentity.title,`Created by ${landingIdentity.creator}`,landingRights.motto,'have no license yet',landingRights.previews])assert.ok(html.includes(t),t);assert.match(html,/href="artist-tutorial\/index\.html#licensing-terms"/);});
test('the page is static: no scripts, no duplicate ids, course previews rendered inline',()=>{assert.doesNotMatch(html,/<script\b/i);const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);assert.equal((html.match(/<div class="preview" role="img"/g)||[]).length,3);assert.doesNotMatch(html,/\b(?:NaN|undefined)\b/);});

// WCAG 2.x relative luminance and contrast ratio, for the page's own text colors.
const luminance=hex=>{const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4);return 0.2126*r+0.7152*g+0.0722*b;};
const contrast=(a,b)=>{const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (hi+0.05)/(lo+0.05);};
test('every color variable used for text, or as a fill behind white text, meets WCAG AA (4.5:1) against white',()=>{
  const vars=Object.fromEntries([...html.match(/:root\{([^}]*)\}/)[1].matchAll(/--([\w-]+):(#[0-9a-f]{6})/gi)].map(m=>[m[1],m[2]]));
  const used=new Set([...html.matchAll(/(?<![\w-])color:var\(--([\w-]+)\)/g),...html.matchAll(/background:var\(--([\w-]+)\);color:#fff/g)].map(m=>m[1]));
  assert.ok(used.size>=5,[...used].join());
  for(const name of used){assert.ok(vars[name],name);assert.ok(contrast(vars[name],'#ffffff')>=4.5,`${name} ${vars[name]} ${contrast(vars[name],'#ffffff').toFixed(2)}:1`);}
});
