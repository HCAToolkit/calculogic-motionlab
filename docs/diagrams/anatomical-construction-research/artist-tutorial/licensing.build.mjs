/* Carry the complete licensing terms into each generated page, read from LICENSE and LICENSING.md, so a downloaded page keeps its terms offline. */
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL(n,import.meta.url),'utf8');
const escape=t=>t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export const licensingTermsFiles=['LICENSE','LICENSING.md'];
export const licensingTermsMarkup=()=>'<section id="licensing-terms" aria-label="Licensing terms" style="max-width:1280px;margin:20px auto;padding:0 24px;font-size:13px"><details><summary>Licensing terms (full text, included with this page)</summary>'+licensingTermsFiles.map(f=>'<h2 style="font-size:15px">'+f+'</h2><pre style="white-space:pre-wrap;font:12px/1.5 ui-monospace,monospace">'+escape(read(f))+'</pre>').join('')+'</details></section>';
export const withLicensingTerms=html=>{const at=html.lastIndexOf('</body>');if(at<0)throw Error('Generated page has no </body>.');return html.slice(0,at)+licensingTermsMarkup()+html.slice(at);};
