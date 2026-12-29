import './style.css'
import registry from '../.generated/index.json'
import defaultLayout from '../board-layout.json'
import tokens from '../tokens.json'
import {button,card,downloadJSON,el,inspector} from './controls'
import {bounds,fit,pack,zoomAt} from './geometry'
import type {Component,Layout,Point,Preview} from './types'
import {renderReviewRoute} from './review-ui'
const modules=import.meta.glob(['./previews.ts','./previews/**/*.{ts,js}'],{eager:true}) as Record<string,Record<string,Preview>>
// Additional modules may export a named preview. Vite builds trusted local project code; no external imports from metadata.
const components=registry.components as unknown as Component[]
const app=document.querySelector('#app')!
const toolbar=el('header','toolbar'),brand=el('div','brand'),actions=el('div','toolbar-actions')
brand.append(el('h1','',registry.title),el('small','','Live components · portable contracts'))
const search=el('input');search.placeholder='Find component or group';search.setAttribute('aria-label','Search components')
const viewport=el('main','viewport'),world=el('div','world'),zoomLabel=el('output','zoom-label','100%')
viewport.append(world);app.append(toolbar,viewport)
const key='ui-board-layout:'+registry.title+':'+JSON.stringify(defaultLayout)
function validLayout(value:unknown):value is Layout{
  if(!value||typeof value!=='object')return false
  const v=value as Layout
  return v.schemaVersion===1&&[v.groups,v.components].every(map=>map&&typeof map==='object'&&!Array.isArray(map)&&Object.values(map).every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)))
}
function localLayout():Layout{try{const data=JSON.parse(localStorage.getItem(key)??'null');if(validLayout(data))return data}catch{}return structuredClone(defaultLayout) as Layout}
let layout=localLayout(),scale=1,offset:Point={x:40,y:40},list=false
const setView=()=>{world.style.transform='translate('+offset.x+'px,'+offset.y+'px) scale('+scale+')';zoomLabel.textContent=Math.round(scale*100)+'%'}
function save(){try{localStorage.setItem(key,JSON.stringify(layout))}catch{}}
function at(e:MouseEvent){const rect=viewport.getBoundingClientRect();return {x:e.clientX-rect.left,y:e.clientY-rect.top}}
function zoom(factor:number,point={x:viewport.clientWidth/2,y:viewport.clientHeight/2}){({scale,offset}=zoomAt(scale,offset,point,factor));setView()}
function drag(handle:HTMLElement,onMove:(delta:Point)=>void,onEnd:()=>void){
 handle.addEventListener('pointerdown',e=>{
  if(list||e.button!==0||(e.target as Element).closest('button,input,select,textarea,a'))return
  e.preventDefault();e.stopPropagation();handle.setPointerCapture(e.pointerId)
  const start={x:e.clientX,y:e.clientY};const move=(m:PointerEvent)=>onMove({x:(m.clientX-start.x)/scale,y:(m.clientY-start.y)/scale})
  const end=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',end);handle.removeEventListener('pointercancel',end);onEnd()}
  handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end)
 })
}
const groups=new Map<string,HTMLElement>()
const positions=new Map<string,Point>()
function pos(node:HTMLElement,p:Point){node.style.left=p.x+'px';node.style.top=p.y+'px'}
function layoutGroups(){
 if(list)return
 const measures:{id:string;width:number;height:number}[]=[]
 for(const [group,node] of groups){
  const content=node.querySelector<HTMLElement>('.group-content')!,cards=[...content.querySelectorAll<HTMLElement>(':scope > .component-card')]
  const auto=pack(cards.map(c=>({id:c.dataset.id!,width:c.offsetWidth,height:c.offsetHeight})),1120,18)
  const occupiedBottom=cards.reduce((b,c)=>{const p=layout.components[c.dataset.id!];return p?Math.max(b,p.y+c.offsetHeight+18):b},0)
  const rects=cards.map(c=>{const id=c.dataset.id!,p=layout.components[id]??{x:auto[id].x,y:occupiedBottom+auto[id].y};layout.components[id]=p;positions.set(id,p);pos(c,p);return {...p,width:c.offsetWidth,height:c.offsetHeight}})
  const b=bounds(rects)
  content.style.width=Math.max(260,b.x+b.width+18)+'px';content.style.height=Math.max(100,b.y+b.height+18)+'px'
  // Negative coordinates are permitted; group overflow is intentionally visible.
  measures.push({id:group,width:node.offsetWidth,height:node.offsetHeight})
 }
 const auto=pack(measures,1550,54)
 // Preserve explicit positions and place only new groups after existing explicit groups rather than overlapping.
 let bottom=0
 for(const m of measures){const p=layout.groups[m.id];if(p)bottom=Math.max(bottom,p.y+m.height+54)}
 for(const m of measures){const p=layout.groups[m.id]??(bottom>0?{x:auto[m.id].x,y:bottom+auto[m.id].y}:auto[m.id]);layout.groups[m.id]=p;positions.set('group:'+m.id,p);pos(groups.get(m.id)!,p)}
}
function fitBoard(node?:HTMLElement){
 if(list)return
 const selected=node?[node]:[...groups.values()]
 const rects=selected.map(n=>({...positions.get('group:'+n.dataset.group!)!,width:n.offsetWidth,height:n.offsetHeight}))
 ;({scale,offset}=fit(bounds(rects),viewport.clientWidth,viewport.clientHeight,32));setView()
}
function render(){
 groups.clear();positions.clear();world.replaceChildren()
 const q=search.value.trim().toLowerCase()
 const visible=components.filter(c=>[c.name,c.id,c.group,c.feature,c.description,...Object.keys(c.implementations),...Object.values(c.implementations).map(i=>i.status)].some(s=>s?.toLowerCase().includes(q)))
 const grouped=new Map<string,Component[]>();for(const c of visible){const items=grouped.get(c.group)??[];items.push(c);grouped.set(c.group,items)}
 for(const [group,items] of grouped){
  const section=el('section','component-group');section.dataset.group=group
  const heading=el('header','group-heading');heading.append(el('h2','',group),el('span','count',String(items.length)),button('Fit group',()=>fitBoard(section)))
  const content=el('div','group-content');section.append(heading,content);groups.set(group,section);world.append(section)
  drag(heading,d=>{const base=positions.get('group:'+group)!;const p={x:base.x+d.x,y:base.y+d.y};layout.groups[group]=p;pos(section,p)},()=>{positions.set('group:'+group,layout.groups[group]??positions.get('group:'+group)!);save()})
  for(const component of items){
   const module=modules['./'+component.preview.replace(/^src\//,'')];const preview=module?.[component.exportName]??(()=>el('p','preview-error','Preview export unavailable'))
   const node=card(component,preview,v=>inspector(component,v,preview));content.append(node)
   drag(node.querySelector<HTMLElement>('.component-head')!,d=>{const base=positions.get(component.id)!;const p={x:Math.max(0,base.x+d.x),y:Math.max(0,base.y+d.y)};layout.components[component.id]=p;pos(node,p)},()=>{positions.set(component.id,layout.components[component.id]??positions.get(component.id)!);save();layoutGroups()})
  }
 }
 if(!visible.length)world.append(el('p','empty','No matching components.'))
 layoutGroups();save()
}
search.oninput=render
const importInput=el('input');importInput.type='file';importInput.accept='application/json';importInput.hidden=true
importInput.onchange=async()=>{try{const value=JSON.parse(await importInput.files![0].text());if(!validLayout(value))throw Error('Invalid layout');layout=value;save();render();fitBoard()}catch(err){alert(String(err))}finally{importInput.value=''}}
actions.append(search,button('−',()=>zoom(.8)),zoomLabel,button('+',()=>zoom(1.25)),button('Fit',()=>fitBoard()),button('Auto layout',()=>{layout={schemaVersion:1,groups:{},components:{}};save();render();fitBoard()}),button('Export layout',()=>downloadJSON('board-layout.json',layout)),button('Import',()=>importInput.click()),importInput,button('Theme',()=>document.documentElement.classList.toggle('dark')),button('List / board',()=>{list=!list;app.classList.toggle('list-mode',list);render();if(!list)fitBoard()}))
toolbar.append(brand,actions)
viewport.addEventListener('wheel',e=>{if(list)return;if(e.ctrlKey||e.metaKey){e.preventDefault();zoom(Math.exp(-e.deltaY*.01),at(e))}else{e.preventDefault();offset={x:offset.x-e.deltaX,y:offset.y-e.deltaY};setView()}},{passive:false})
viewport.addEventListener('pointerdown',e=>{if(list||e.button!==0||!(e.target===viewport||e.target===world))return;viewport.setPointerCapture(e.pointerId);let prev={x:e.clientX,y:e.clientY};const move=(m:PointerEvent)=>{offset.x+=m.clientX-prev.x;offset.y+=m.clientY-prev.y;prev={x:m.clientX,y:m.clientY};setView()};const end=()=>{viewport.removeEventListener('pointermove',move);viewport.removeEventListener('pointerup',end);viewport.removeEventListener('pointercancel',end)};viewport.addEventListener('pointermove',move);viewport.addEventListener('pointerup',end);viewport.addEventListener('pointercancel',end)})
const root=document.documentElement
for(const [name,token] of Object.entries(tokens.color)){root.style.setProperty('--token-'+name,'rgb('+token.$value.components.map(c=>Math.round(c*255)).join(' ')+')')}
root.style.setProperty('--token-space',tokens.spacing.unit.$value.value+tokens.spacing.unit.$value.unit);root.style.setProperty('--token-motion',tokens.motion.quick.$value.value+tokens.motion.quick.$value.unit)
if(window.innerWidth<700){list=true;app.classList.add('list-mode')}
let lastWidth=viewport.clientWidth
const resize=new ResizeObserver(()=>{if(viewport.clientWidth!==lastWidth){lastWidth=viewport.clientWidth;if(!list)fitBoard()}});resize.observe(viewport)
const previewFor=(component:Component)=>modules['./'+component.preview.replace(/^src\//,'')]?.[component.exportName]??(()=>el('p','preview-error','Preview export unavailable'))
if(!renderReviewRoute(app as HTMLElement,components,previewFor,registry.sourceFingerprint)){render();if(!list)requestAnimationFrame(()=>fitBoard())}
