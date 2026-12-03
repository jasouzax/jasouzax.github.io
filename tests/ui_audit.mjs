/** Exhaustive generated-route layout audit. Build and serve on :8124 first; args: theme mode.
 * Reports and representative screenshots stay in .cache/ui-review; no provider actions are performed. */
import {chromium} from '@playwright/test';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const files=JSON.parse(readFileSync('dist/.jazu_output.json','utf8')).filter(f=>f.endsWith('.html'));
const routes=files.map(file=>'/'+file.replace(/(^|\/)index\.html$/,'$1').replace(/\/$/,'')).map(path=>path||'/');
const theme=process.argv[2]||'default',mode=process.argv[3]||'light',out='.cache/ui-review/'+theme+'-'+mode;
const browser=await chromium.launch({channel:'chrome'}),context=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:mode,reducedMotion:'reduce'}),page=await context.newPage();
await context.addInitScript(theme=>{localStorage.setItem('jazu_theme',theme);localStorage.setItem('jazu_mode','auto')},theme);
const results=[];let errors=[];page.on('pageerror',e=>errors.push(e.message));
mkdirSync(out,{recursive:true});
const screenshots=new Set(['/','/privacy','/sitemap','/work','/server','/projects/stesis','/blogs/chaos-theory','/events/usa','/desk','/desk/network','/desk/image-editor','/desk/python','/404.html','/offline.html','/ja','/ja/sitemap']);
async function metrics(){return page.evaluate(()=>{
 const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[hidden],template')};
 const name=e=>e.getAttribute('aria-label')||(e.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' ').trim()||e.getAttribute('title')||e.textContent?.trim()||'';
 const short=e=>({tag:e.tagName.toLowerCase(),id:e.id,class:e.className?.baseVal??e.className,text:name(e).slice(0,100)});
 const controls=[...document.querySelectorAll('button,a,summary,input,select,textarea')].filter(visible);
 const unnamed=controls.filter(e=>e.matches('button,summary')&&!name(e)||e.matches('input:not([type=hidden]):not([type=button]):not([type=submit]),select,textarea')&&!e.getAttribute('aria-label')&&!e.getAttribute('aria-labelledby')&&!e.labels?.length&&!e.getAttribute('title')).map(short);
 const iconOnly=controls.filter(e=>e.matches('button,summary,a')&&!e.getAttribute('aria-label')&&!e.getAttribute('aria-labelledby')&&!e.getAttribute('title')&&/^[\s\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]+$/u.test(e.textContent||'')).map(short);
 const small=controls.filter(e=>e.matches('button,summary')&&e.closest('#head')===null).map(e=>({e,r:e.getBoundingClientRect()})).filter(({r})=>r.width<20||r.height<20).map(({e,r})=>({...short(e),width:Math.round(r.width),height:Math.round(r.height)})).slice(0,15);
 const clipped=controls.filter(e=>e.matches('input,textarea,select')&&(!e.closest('.desk_wbox_head')||e.matches(':focus'))).filter(e=>{const r=e.getBoundingClientRect();return r.right>innerWidth+2||r.left< -2}).map(short);
 const ids=[...document.querySelectorAll('[id]')].map(e=>e.id),duplicates=[...new Set(ids.filter((id,i)=>ids.indexOf(id)!==i))];
 return {title:document.title,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth+2,h1:document.querySelectorAll('h1').length,unnamed,iconOnly,small,clipped,duplicates,dialogs:[...document.querySelectorAll('dialog,[role=dialog]')].map(short)};
})}
for(const [i,route]of routes.entries()){
 errors=[];const item={route};try{
  await page.setViewportSize({width:1440,height:1000});const response=await page.goto('http://127.0.0.1:8124'+route,{waitUntil:'domcontentloaded',timeout:30000});item.status=response.status();
  if(await page.locator('#main-content').count())await page.locator('#main-content').evaluate(e=>new Promise(resolve=>{if(!e.hasAttribute('inert'))return resolve();const observer=new MutationObserver(()=>{if(!e.hasAttribute('inert')){observer.disconnect();resolve()}});observer.observe(e,{attributes:true,attributeFilter:['inert']});setTimeout(()=>{observer.disconnect();resolve()},15000)}));
  await page.evaluate(()=>document.fonts.ready);item.desktop=await metrics();
  if(screenshots.has(route))await page.screenshot({path:out+'/' +(route.replace(/[^a-z0-9-]/gi,'_')||'home')+'-desktop.png'});
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));item.portrait=await metrics();
  if(screenshots.has(route))await page.screenshot({path:out+'/' +(route.replace(/[^a-z0-9-]/gi,'_')||'home')+'-portrait.png'});
 }catch(error){item.error=error.message}item.errors=errors;results.push(item);writeFileSync(out+'/routes.json',JSON.stringify(results,null,2));
 if(i%20===0||i===routes.length-1)console.log(JSON.stringify({checked:i+1,total:routes.length,route,failures:results.filter(r=>r.error).length,overflow:results.filter(r=>r.desktop?.overflow||r.portrait?.overflow).length}));
}
await browser.close();console.log('Completed all page renders.');

const failures=results.filter(item=>item.error||item.errors.length||item.desktop?.overflow||item.portrait?.overflow||item.desktop?.unnamed.length||item.portrait?.unnamed.length||item.desktop?.duplicates.length||item.portrait?.duplicates.length);
console.log(JSON.stringify({routes:results.length,failures:failures.map(item=>item.route)}));
if(failures.length)process.exitCode=1;
