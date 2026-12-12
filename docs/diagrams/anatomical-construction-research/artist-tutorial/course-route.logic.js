/* Course URL state: which lesson the hash names and whether the course shell is hidden for embedding. Pure; tutorial.build.js applies it to the page. */
const CourseRoute=(()=>{
 const embedFlag='embed';
 const decode=part=>{try{return decodeURIComponent(part);}catch{return part;}};
 const parse=(hash,ids)=>{
  const parts=String(hash||'').replace(/^#/,'').split('&').map(decode).filter(Boolean);
  const embed=parts.includes(embedFlag),requested=parts.find(p=>p!==embedFlag)??null,known=requested===null||ids.includes(requested);
  return {id:known&&requested!==null?requested:ids[0],embed,requested,known};
 };
 const format=({id,embed})=>'#'+encodeURIComponent(id)+(embed?'&'+embedFlag:'');
 return {embedFlag,parse,format};
})();
