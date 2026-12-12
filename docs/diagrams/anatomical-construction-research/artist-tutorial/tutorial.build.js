/* One curriculum shell routes to two mounted presentations of the same character. */
const headRoot=document.getElementById('head-view').attachShadow({mode:'open'}),bodyRoot=document.getElementById('body-view').attachShadow({mode:'open'});
headRoot.innerHTML=markup.head;bodyRoot.innerHTML=markup.body;
const views={head:mountHeadLesson(headRoot,shared),body:mountBodyLesson(bodyRoot,shared)};
const roots={head:headRoot,body:bodyRoot};
const select=document.getElementById('course-select'),lessons=ArtistCourse.lessons;
let index=0,shown=false,embed=false;
const ids=lessons.map(l=>l.id),notice=document.getElementById('course-notice');
for(const c of ArtistCourse.chapters){const group=document.createElement('optgroup');group.label=c.title;for(const lesson of c.lessons){const option=document.createElement('option');option.value=lesson.id;option.textContent=lesson.title;group.append(option);}select.append(group);}
function show(i,{record=true}={}){index=Math.max(0,Math.min(lessons.length-1,i));shown=true;const lesson=lessons[index];for(const name of ['head','body'])document.getElementById(name+'-view').hidden=name!==lesson.area;
 select.value=lesson.id;document.getElementById('course-chapter').textContent=ArtistCourse.chapters.find(c=>c.lessons.includes(lesson)).title;document.getElementById('course-title').textContent=lesson.title;document.getElementById('course-objective').textContent=lesson.objective;document.getElementById('course-count').textContent=`${index+1} / ${lessons.length}`;document.getElementById('course-prev').disabled=index===0;document.getElementById('course-next').disabled=index===lessons.length-1;
 views[lesson.area].selectLesson(lesson);window.scrollTo(0,0);roots[lesson.area].dispatchEvent(new Event('lesson-visible'));
 if(record){notice.hidden=true;const hash=CourseRoute.format({id:lesson.id,embed});if(location.hash!==hash)history.pushState(null,'',hash);}}
// The hash selects the lesson and the embed presentation; back, forward and edited addresses all route here.
function route(){const r=CourseRoute.parse(location.hash,ids);embed=r.embed;document.documentElement.classList.toggle('embed',embed);notice.hidden=r.known;
 if(!r.known){notice.textContent=`There is no lesson named "${r.requested}". Showing the first lesson.`;history.replaceState(null,'',CourseRoute.format({id:r.id,embed}));}
 const i=ids.indexOf(r.id);if(!shown||i!==index)show(i,{record:false});}
addEventListener('hashchange',route);addEventListener('popstate',route);
select.onchange=()=>show(lessons.findIndex(l=>l.id===select.value));document.getElementById('course-prev').onclick=()=>show(index-1);document.getElementById('course-next').onclick=()=>show(index+1);
shared.subscribe((_,saved)=>{document.getElementById('sync-status').textContent=saved?'Character synced · head saved':'Character synced · current session';});
const nav=document.querySelector('.top');const resize=()=>document.documentElement.style.setProperty('--tutorial-offset',`${nav.getBoundingClientRect().height+10}px`);resize();new ResizeObserver(resize).observe(nav);
// Reuse existing renderer and controls; suppress duplicated legacy headings in the combined course.
for(const root of Object.values(roots))root.querySelector('header').hidden=true;
route();
