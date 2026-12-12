/* One curriculum shell routes to two mounted presentations of the same character. */
const headRoot=document.getElementById('head-view').attachShadow({mode:'open'}),bodyRoot=document.getElementById('body-view').attachShadow({mode:'open'});
headRoot.innerHTML=markup.head;bodyRoot.innerHTML=markup.body;
const views={head:mountHeadLesson(headRoot,shared),body:mountBodyLesson(bodyRoot,shared)};
const roots={head:headRoot,body:bodyRoot};
const select=document.getElementById('course-select'),lessons=ArtistCourse.lessons;
let index=0,shown=false,embed=false;
const ids=lessons.map(l=>l.id),notice=document.getElementById('course-notice'),embedNote=document.getElementById('course-embed-note');
// An embedding website's frame may be denied storage; say so in embed mode and offer the portable exports.
const storageAvailable=(()=>{try{const k='motionlab-storage-check';localStorage.setItem(k,'1');localStorage.removeItem(k);return true;}catch{return false;}})();
document.getElementById('course-embed-storage').textContent=storageAvailable?'Your browser may keep changes made in this embedded view, but it may also keep them separately for each website or clear them.':'Your browser does not allow this embedded view to save changes, so they last only while the page is open.';
document.getElementById('course-export').onclick=()=>roots.body.getElementById('export-character').click();
for(const c of ArtistCourse.chapters){const group=document.createElement('optgroup');group.label=c.title;for(const lesson of c.lessons){const option=document.createElement('option');option.value=lesson.id;option.textContent=lesson.title;group.append(option);}select.append(group);}
function show(i,{record=true}={}){index=Math.max(0,Math.min(lessons.length-1,i));shown=true;const lesson=lessons[index];for(const name of ['head','body'])document.getElementById(name+'-view').hidden=name!==lesson.area;
 select.value=lesson.id;document.getElementById('course-chapter').textContent=ArtistCourse.chapters.find(c=>c.lessons.includes(lesson)).title;document.getElementById('course-title').textContent=lesson.title;document.getElementById('course-objective').textContent=lesson.objective;document.getElementById('course-count').textContent=`${index+1} / ${lessons.length}`;document.getElementById('course-prev').disabled=index===0;document.getElementById('course-next').disabled=index===lessons.length-1;
 views[lesson.area].selectLesson(lesson);window.scrollTo(0,0);roots[lesson.area].dispatchEvent(new Event('lesson-visible'));
 if(record){notice.hidden=true;const hash=CourseRoute.format({id:lesson.id,embed});if(location.hash!==hash)history.pushState(null,'',hash);}
 document.getElementById('course-full-link').href=location.pathname+CourseRoute.format({id:lesson.id,embed:false});}
// The hash selects the lesson and the embed presentation; back, forward and edited addresses all route here.
function route(){const r=CourseRoute.parse(location.hash,ids);
 // A hash naming an element of the page itself (such as appended licensing terms) is an in-page anchor, not a lesson.
 const anchor=!r.known&&!r.embed?document.getElementById(r.requested):null;
 if(anchor&&!anchor.closest('.lesson')){if(!shown)show(0,{record:false});notice.hidden=true;for(const d of [anchor,...anchor.querySelectorAll('details')])if(d.tagName==='DETAILS')d.open=true;anchor.scrollIntoView();return;}
 embed=r.embed;document.documentElement.classList.toggle('embed',embed);embedNote.hidden=!embed;notice.hidden=r.known;
 if(!r.known){notice.textContent=`There is no lesson named "${r.requested}". Showing the first lesson.`;history.replaceState(null,'',CourseRoute.format({id:r.id,embed}));}
 const i=ids.indexOf(r.id);if(!shown||i!==index)show(i,{record:false});}
addEventListener('hashchange',route);addEventListener('popstate',route);
select.onchange=()=>show(lessons.findIndex(l=>l.id===select.value));document.getElementById('course-prev').onclick=()=>show(index-1);document.getElementById('course-next').onclick=()=>show(index+1);
shared.subscribe((_,saved)=>{document.getElementById('sync-status').textContent=saved?'Character synced · head saved':'Character synced · current session';});
const nav=document.querySelector('.top');// Sticky lesson panels sit below the course bar only while the bar itself is sticky (it scrolls away on narrow screens).
const resize=()=>document.documentElement.style.setProperty('--tutorial-offset',`${getComputedStyle(nav).position==='sticky'?nav.getBoundingClientRect().height+10:10}px`);resize();new ResizeObserver(resize).observe(nav);
// Reuse existing renderer and controls; suppress duplicated legacy headings in the combined course.
for(const root of Object.values(roots))root.querySelector('header').hidden=true;
// Route once parsing finishes: content appended after this script (the licensing terms) can then be an anchor target.
if(document.readyState==='loading')addEventListener('DOMContentLoaded',route,{once:true});else route();
