import type {Prop,Props,Variant,Component,Preview} from './types'
export const el=<T extends keyof HTMLElementTagNameMap>(tag:T,cls='',text='')=>{const e=document.createElement(tag);e.className=cls;if(text)e.textContent=text;return e}
export function button(label:string,fn:()=>void,cls='control'){const b=el('button',cls,label);b.type='button';b.addEventListener('click',fn);return b}
// Public assets must resolve relative to this board or frozen snapshot, never the host root.
export function publicAsset(path:string){
 const parts=path.split('/')
 if(!path||parts.some(p=>!p||p==='.'||p==='..'||/[\\?#:]/.test(p)||/%(?:2e|2f|5c)/i.test(p))||['reviews','review-snapshots','review-revisions'].includes(parts[0]))throw Error('Use a relative public asset path')
 return new URL(parts.map(encodeURIComponent).join('/'),document.baseURI).href
}
export const defaults=(component:Component)=>Object.fromEntries(Object.entries(component.props).map(([key,v])=>[key,v.default]))
export function propsControl(name:string,prop:Prop,value:Props[string],change:(value:Props[string])=>void){
  const label=el('label','field');label.append(el('span','',name))
  if(prop.type==='enum'){
    const select=el('select');for(const v of prop.options??[]){const option=el('option','',v);option.value=v;select.append(option)}select.value=String(value);select.onchange=()=>change(select.value);label.append(select)
  }else{
    const input=el('input');input.type=prop.type==='boolean'?'checkbox':prop.type==='number'?'number':'text'
    if(prop.type==='boolean')input.checked=Boolean(value);else input.value=String(value)
    if(prop.min!==undefined)input.min=String(prop.min);if(prop.max!==undefined)input.max=String(prop.max);if(prop.step!==undefined)input.step=String(prop.step)
    input.oninput=()=>{if(prop.type==='boolean')change(input.checked);else if(prop.type==='number'){if(input.validity.valid&&Number.isFinite(input.valueAsNumber))change(input.valueAsNumber)}else change(input.value)}
    label.append(input)
  }
  return label
}
export function card(component:Component,preview:Preview,inspect:(variant:Variant)=>void){
  const node=el('article','component-card');node.dataset.id=component.id
  const head=el('header','component-head');const states=Object.entries(component.implementations).map(([p,v])=>p+(v.verification?.scope?' '+v.verification.scope:'')+': '+(v.status??'not_run'))
  const name=el('div');name.append(button(component.name,()=>inspect(component.variants[0]??{name:'Default',props:{}}),'name-button'),el('small','status',states.join(' · ')))
  const controls=el('div','card-actions');controls.append(button('Inspect',()=>inspect(component.variants[0]??{name:'Default',props:{}})));if(Object.keys(component.implementations).length){const review=el('a','control','Review');review.href='?'+new URLSearchParams({focus:component.id});controls.append(review)}head.append(name,controls)
  const versions=el('div','variants')
  for(const variant of component.variants.length?component.variants:[{name:'Default',props:{}}]){const v=el('div','variant');v.append(button(variant.name,()=>inspect(variant),'variant-name'),preview({...defaults(component),...variant.props},()=>{}));versions.append(v)}
  node.append(head,versions);return node
}
export function downloadJSON(name:string,data:unknown){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}));const a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
let activeInspector:HTMLElement|null=null
let restoreFocus:HTMLElement|null=null
export function inspector(component:Component,variant:Variant,preview:Preview){
  const previous=activeInspector
  if(!previous)restoreFocus=document.activeElement instanceof HTMLElement?document.activeElement:null
  previous?.remove()
  const panel=el('aside','inspector inspector-sidebar');panel.setAttribute('aria-label',component.name+' inspector');activeInspector=panel
  const host=document.querySelector('#app')??document.body;host.classList.add('inspector-open')
  const clearSelected=()=>host.querySelectorAll('.component-card[data-inspected]').forEach(node=>node.removeAttribute('data-inspected'))
  clearSelected();for(const card of host.querySelectorAll<HTMLElement>('.group-content > .component-card'))if(card.dataset.id===component.id)card.dataset.inspected='true'
  const close=button('Close',()=>{if(activeInspector!==panel)return;panel.remove();activeInspector=null;host.classList.remove('inspector-open');clearSelected();document.removeEventListener('keydown',escape);restoreFocus?.focus();restoreFocus=null})
  function escape(e:KeyboardEvent){if(e.key==='Escape'&&!e.defaultPrevented&&activeInspector===panel){e.preventDefault();close.click()}}
  // Each replacement cleans up the previous keyboard listener.
  previous?.dispatchEvent(new Event('inspector-replaced'))
  panel.addEventListener('inspector-replaced',()=>document.removeEventListener('keydown',escape),{once:true})
  document.addEventListener('keydown',escape)
  const heading=el('header','inspector-heading');heading.append(el('div','',component.group),el('h2','',component.name),close)
  const body=el('div','inspector-body'),stage=el('div','stage'),fields=el('section','props-panel'),events=el('ol','events')
  const variants=component.variants.length?component.variants:[{name:'Default',props:{}}]
  let selected=variants.find(v=>v.name===variant.name)??variants[0]
  let props={...defaults(component),...selected.props}
  function emit(event:string,value?:unknown){events.prepend(el('li','',event+(value===undefined?'':' · '+JSON.stringify(value))));while(events.children.length>20)events.lastElementChild?.remove()}
  function render(){stage.replaceChildren(preview({...props},emit))}
  function reset(){props={...defaults(component),...selected.props};events.replaceChildren();render();renderFields()}
  const variantField=el('label','field');variantField.append(el('span','','Variant'))
  const select=el('select');select.setAttribute('aria-label','Variant');for(const v of variants){const option=el('option','',v.name);option.value=v.name;select.append(option)}select.value=selected.name;select.onchange=()=>{selected=variants.find(v=>v.name===select.value)!;reset()};variantField.append(select)
  const changed=el('p','muted')
  function describeChanges(){const edited=Object.keys(props).filter(k=>props[k]!==({...defaults(component),...selected.props})[k]);changed.textContent=edited.length?'Preview edits: '+edited.join(', '):'No preview edits. Registered variants are unchanged.'}
  function renderFields(){fields.replaceChildren(el('h3','','Props'),el('small','muted','Edits affect this preview only.'),variantField);for(const [key,spec] of Object.entries(component.props))fields.append(propsControl(key,spec,props[key],v=>{props={...props,[key]:v};render();describeChanges()}));fields.append(changed,button('Reset props',reset));describeChanges()}
  const spec=el('section','inspector-contract');spec.append(el('h3','','Specification'),el('p','muted',component.description))
  const cases=component.contractData?.cases??[];if(!cases.length)spec.append(el('p','muted','No registered behavior contract.'))
  for(const c of cases){const detail=el('details','contract-case');detail.append(el('summary','',c.description??c.id),el('small','muted','Initial: '+JSON.stringify(c.initial)),el('small','muted','Actions: '+JSON.stringify(c.actions)),el('small','muted','Expected: '+JSON.stringify(c.expected)));spec.append(detail)}
  const evidence=el('section','props-panel');evidence.append(el('h3','','Verification & files'))
  for(const [platform,impl] of Object.entries(component.implementations)){const d=el('div','implementation');d.append(el('strong','',platform+' · '+(impl.verification?.scope??'unconfigured')+' · '+(impl.status??'not_run')),el('small','muted',impl.evidence?.detail??'No current matching evidence.'));for(const id of impl.evidence?.executedIds??[])d.append(el('code','','Test: '+id));for(const r of [...impl.source,...impl.tests])d.append(el('code','',r.path+(r.entry?' / '+r.entry:'')));evidence.append(d)}
  if(!Object.keys(component.implementations).length)evidence.append(el('p','muted','No registered implementations.'))
  const eventDetails=el('details','contract-case');eventDetails.append(el('summary','','Interaction events'),events)
  body.append(el('h3','','Live preview'),stage,fields,spec,evidence,eventDetails);panel.append(heading,body);host.append(panel);render();renderFields();close.focus()
  return panel
}
