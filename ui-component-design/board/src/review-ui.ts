import {button,defaults,el,inspector} from './controls'
import type {Component,Preview,Variant} from './types'
import {specDiff} from './spec-diff'

export type ReviewTarget={id:string;variant?:string}
type Version={hash:string;sourceFingerprint:string;capturedAt:string;targets:ReviewTarget[];specifications?:Component[]}
type Review={schemaVersion:1|2;id:string;title:string;checks:string[];summary?:string;targets:ReviewTarget[];baseline:Version|null;candidate:Version|null;revisionHash?:string|null;approval?:{hash:string;revisionHash?:string;approvedAt:string}}
const idPattern=/^[-a-z0-9]+$/
const hashPattern=/^[a-f0-9]{64}$/
const defaultsVariant:Variant={name:'Default',props:{}}
const pretty=(value:unknown):string=>value===null?'none':typeof value==='object'?JSON.stringify(value):String(value)
function fields(value:Record<string,unknown>){const d=el('dl','spec-fields');for(const [k,v] of Object.entries(value)){d.append(el('dt','',k),el('dd','',pretty(v)))}return d}
function actionText(a:Record<string,unknown>){return Object.entries(a).map(([k,v])=>k==='type'?pretty(v):k+': '+pretty(v)).join(' · ')}
function reviewLink(target:ReviewTarget,embedded=false){const q=new URLSearchParams({focus:target.id});if(target.variant)q.set('variant',target.variant);if(embedded)q.set('embed','1');return '?'+q}
function anchor(label:string,href:string){const a=el('a','control',label);a.href=href;return a}
function statusBadge(platform:string,status:string){const e=el('span','review-badge',platform+' · '+status.replace('_',' '));e.dataset.status=status;return e}
function spec(component:Component){
 const section=el('section','review-spec');section.append(el('h3','','Behavior contract'))
 const cases=component.contractData?.cases??[]
 if(!cases.length)section.append(el('p','muted','No registered contract.'))
 for(const c of cases){
  const row=el('details','contract-case');const summary=el('summary','',c.description??c.id.replaceAll('-',' '));row.append(summary,el('small','muted','Initial state'),fields(c.initial),el('small','muted','Actions'))
  const list=el('ol','contract-actions');for(const a of c.actions)list.append(el('li','',actionText(a)));if(c.actions.length)row.append(list);else row.append(el('p','muted','No action'))
  row.append(el('small','muted','Expected state'),fields(c.expected));section.append(row)
 }
 return section
}
export function focusCard(component:Component,preview:Preview,variantName?:string,embedded=false){
 const wrap=el('article','review-component');wrap.dataset.id=component.id
 const head=el('header','review-component-head');head.append(el('div','review-eyebrow',component.group),el('h2','',component.name),el('p','muted',component.description))
 const badges=el('div','review-badges');for(const [platform,impl] of Object.entries(component.implementations))badges.append(statusBadge(platform+' · '+(impl.verification?.scope??'unconfigured'),impl.status??'not_run'))
 head.append(badges);wrap.append(head)
 const evidence=el('details','review-paths');evidence.append(el('summary','','Verification evidence'))
 for(const [platform,impl] of Object.entries(component.implementations)){
  const info=el('section','review-evidence');info.append(el('h4','',platform+' · '+(impl.verification?.scope??'unconfigured')+' · '+(impl.status??'not_run')))
  if(impl.evidence){const e=impl.evidence;info.append(el('p','muted',e.detail));if(e.runner)info.append(el('code','',e.runner));if(e.browserCheck)info.append(el('code','','Browser check: '+e.browserCheck));if(e.testTarget)info.append(el('code','','Test target: '+e.testTarget));for(const f of e.executedFiles??[])info.append(el('code','','Test file: '+f));for(const id of e.executedIds??[])info.append(el('code','','Test ID: '+id))}
  else info.append(el('p','muted','No current matching evidence.'))
  evidence.append(info)
 }
 evidence.classList.add('evidence-details');wrap.append(evidence)
 const variants=component.variants.length?component.variants:[defaultsVariant]
 const selected=variantName?variants.filter(v=>v.name===variantName):variants
 if(!selected.length){wrap.append(el('p','review-error','Variant not present in this version: '+variantName));return wrap}
 const grid=el('div','review-variants');for(const variant of selected){
  const card=el('section','review-variant');card.dataset.variant=variant.name
  const title=el('header','review-variant-head');title.append(el('h3','',variant.name),button('Props',()=>inspector(component,variant,preview)))
  const stage=el('div','review-stage'),event=el('output','review-event','Interact with the preview')
  const reset=()=>{event.textContent='Interact with the preview';stage.replaceChildren(preview({...defaults(component),...variant.props},(name,value)=>{event.textContent=name+(value===undefined?'':' · '+pretty(value))}))}
  title.append(button('Reset',reset));reset();card.append(title,stage,event);grid.append(card)
 }
 wrap.append(grid,spec(component))
 if(!embedded){const paths=el('details','review-paths');paths.append(el('summary','','Implementation & test files'));for(const [platform,impl] of Object.entries(component.implementations)){paths.append(el('h4','',platform));for(const [kind,refs] of [['Source',impl.source],['Tests',impl.tests],['Test support',impl.testSupport??[]]] as const){paths.append(el('small','muted',kind));for(const r of refs)paths.append(el('code','',r.path+(r.entry?' / '+r.entry:'')))}}wrap.append(paths)}
 return wrap
}
function validTarget(t:unknown):t is ReviewTarget{return Boolean(t&&typeof t==='object'&&'id' in t&&typeof t.id==='string'&&idPattern.test(t.id)&&(!('variant' in t)||typeof t.variant==='string'))}
function validVersion(v:unknown):v is Version{return Boolean(v&&typeof v==='object'&&'hash' in v&&typeof v.hash==='string'&&hashPattern.test(v.hash)&&'sourceFingerprint' in v&&typeof v.sourceFingerprint==='string'&&hashPattern.test(v.sourceFingerprint)&&'targets' in v&&Array.isArray(v.targets)&&v.targets.every(validTarget))}
function versionFrame(version:Version,target:ReviewTarget){
 const frame=el('iframe','review-frame')
 frame.title=target.id+' · '+version.hash.slice(0,8)
 // Only the content-addressed local snapshot directory. No arbitrary URLs from the review recipe.
 frame.src='./review-snapshots/'+version.hash+'/index.html'+reviewLink(target,true)
 frame.loading='lazy';return frame
}
function assertReview(review:Review,id:string){
 if(!review||![1,2].includes(review.schemaVersion)||review.id!==id||typeof review.title!=='string'||!Array.isArray(review.targets)||!review.targets.length||!review.targets.every(validTarget)||!Array.isArray(review.checks)||!review.checks.every(s=>typeof s==='string')||review.baseline!==null&&!validVersion(review.baseline)||review.candidate!==null&&!validVersion(review.candidate))throw Error('Invalid review')
}
async function fetchCurrent(id:string):Promise<Review>{
 const response=await fetch('./reviews/'+id+'.json',{cache:'no-store'});if(!response.ok)throw Error('Review not found: '+id)
 const review:Review=await response.json();assertReview(review,id);return review
}
async function fetchRevision(id:string,revision:string):Promise<Review>{
 if(!hashPattern.test(revision))throw Error('Invalid review revision')
 const response=await fetch('./review-revisions/'+revision+'.json',{cache:'no-store'});if(!response.ok)throw Error('Frozen revision not found')
 const bytes=await response.arrayBuffer()
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
 if(digest!==revision)throw Error('Frozen revision digest mismatch')
 const frozen:Review=JSON.parse(new TextDecoder().decode(bytes));assertReview(frozen,id);if(frozen.schemaVersion!==2||!frozen.candidate)throw Error('Invalid frozen revision');return frozen
}
async function renderComparison(root:HTMLElement,id:string,currentFingerprint:string,requestedRevision:string|null){
 if(!idPattern.test(id))throw Error('Invalid review ID')
 const current=await fetchCurrent(id).catch(e=>{if(requestedRevision)return null;throw e})
 const revision=requestedRevision??current?.revisionHash??null
 const review=revision?await fetchRevision(id,revision):current
 if(!review)throw Error('No review available')
 if(revision&&!requestedRevision){const url=new URL(location.href);url.searchParams.set('revision',revision);history.replaceState(null,'',url)}
 const currentCandidate=Boolean(revision&&current?.revisionHash===revision&&current.candidate)
 const alreadyApproved=Boolean(revision&&current?.approval?.revisionHash===revision)
 // JSON objects in canonical revisions have sorted keys, so compare canonical value trees, not property insertion order.
 const sorted=(x:unknown)=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
 const sameEnvelope=!revision||Boolean(current&&sorted([current.id,current.title,current.targets,current.checks,current.summary,current.baseline,current.candidate])===sorted([review.id,review.title,review.targets,review.checks,review.summary,review.baseline,review.candidate]))
 const staleSource=Boolean(review.candidate&&review.candidate.sourceFingerprint!==currentFingerprint)
 const snapshotsPresent=await Promise.all([review.baseline,review.candidate].filter((v):v is Version=>Boolean(v)).map(async v=>{try{const result=await fetch('./review-snapshots/'+v.hash+'/index.html',{cache:'no-store'});return result.ok&&(await result.text()).includes('Content-Security-Policy')}catch{return false}})).then(results=>results.every(Boolean))
 const specificationAvailable=Boolean(review.candidate?.specifications?.every(c=>c&&typeof c.id==='string')&&review.targets.every(t=>review.candidate!.specifications!.some(c=>c.id===t.id&&(!t.variant||c.variants.some(v=>v.name===t.variant)||(t.variant==='Default'&&!c.variants.length)))))
 const approvable=currentCandidate&&sameEnvelope&&!staleSource&&snapshotsPresent&&specificationAvailable
 const header=el('header','review-heading');header.append(el('div','review-eyebrow','Review · '+id),el('h1','',review.title))
 const state=alreadyApproved?'Approved revision (historical)':approvable?'Candidate awaiting approval':review.candidate?'Historical or invalidated candidate · not approvable':review.approval?'Approved reference':'Captured reference'
 header.append(el('p','muted',state));root.append(header)
 if(staleSource)root.append(el('p','review-note','Current source differs from the captured candidate. This review is frozen; capture a new candidate before approval.'))
 if(review.candidate&&!revision)root.append(el('p','review-note','Legacy unpinned candidate. Capture a new revision before approval.'))
 if(revision&&current?.revisionHash!==revision&&!alreadyApproved)root.append(el('p','review-note','A newer candidate exists or this review changed. You are viewing the exact older revision, not the current candidate.'))
 if(currentCandidate&&!sameEnvelope)root.append(el('p','review-note','Review scope or metadata changed. Capture a new revision.'))
 if(review.checks.length){const checklist=el('section','review-checklist');checklist.append(el('h2','','What to check'));const ul=el('ol');for(const check of review.checks)ul.append(el('li','',check));checklist.append(ul);root.append(checklist)}
 const baseline=review.baseline,candidate=review.candidate
 if(baseline&&candidate&&baseline.sourceFingerprint===candidate.sourceFingerprint)root.append(el('p','review-note','No registered source changes between these snapshots.'))
 if(candidate&&!specificationAvailable)root.append(el('p','review-note','Captured specification unavailable or target missing. Capture a new candidate for this review interface.'))
 if(!snapshotsPresent)root.append(el('p','review-error','Snapshot unavailable. This revision is not approvable.'))
 if(review.summary!==undefined){const summary=el('section','review-checklist');summary.append(el('h2','','Change summary · author supplied'),el('p','',review.summary||'No summary supplied.'));root.append(summary)}
 else root.append(el('p','muted','No author change summary supplied.'))
 for(const target of review.targets){
  const section=el('section','review-compare');section.append(el('h2','',target.id+(target.variant?' · '+target.variant:'')))
  const candidatePanel=el('article','review-column');candidatePanel.append(el('h3','',candidate?'Candidate · interactive preview':'Captured reference'))
  const shown=candidate??baseline
  if(shown&&snapshotsPresent){candidatePanel.append(el('code','review-hash',shown.hash),versionFrame(shown,target),anchor('Open full snapshot','./review-snapshots/'+shown.hash+'/index.html'+reviewLink(target)))}
  else candidatePanel.append(el('p','muted','No available preview.'))
  const changes=el('section','review-checklist');changes.append(el('h2','','Registered specification changes'))
  if(!candidate)changes.append(el('p','muted','No pending candidate.'))
  else if(!candidate.specifications||baseline&&!baseline.specifications)changes.append(el('p','muted','Structured comparison unavailable for this legacy snapshot.'))
  else {
   const before=baseline?.specifications?.find(c=>c.id===target.id),after=candidate.specifications.find(c=>c.id===target.id)
   if(!after)changes.append(el('p','review-error','Candidate component missing from captured specification.'))
   else {
    const deltas=specDiff(before,after,target.variant)
    if(!deltas.length)changes.append(el('p','muted','No registered specification changes. Implementation may still differ.'))
    for(const delta of deltas){const row=el('details','contract-case');row.append(el('summary','',delta.label),fields({'Previous':delta.before??'Not registered','Candidate':delta.after??'Not registered'}));changes.append(row)}
    const evidence=el('div','review-badges');for(const [platform,impl] of Object.entries(after.implementations))evidence.append(statusBadge(platform+' · '+(impl.verification?.scope??'unconfigured'),impl.status??'not_run'));changes.append(el('h3','','Captured verification'),evidence)
    for(const [platform,impl] of Object.entries(after.implementations)){const detail=el('details','review-paths');detail.append(el('summary','',platform+' evidence'),el('p','muted',impl.evidence?.detail??'No matching evidence.'));for(const x of [...(impl.evidence?.executedFiles??[]),...(impl.evidence?.executedIds??[])])detail.append(el('code','',x));changes.append(detail)}
   }
  }
  if(baseline&&candidate)changes.append(anchor('Open previous snapshot','./review-snapshots/'+baseline.hash+'/index.html'+reviewLink(target)))
  section.append(candidatePanel,changes);root.append(section)
 }
 if(candidate&&revision){const foot=el('footer','review-note');foot.append(el('strong','','Review revision'),el('p','',approvable?'Approve this exact revision after checking it. The hash binds both versions, component targets and checklist.':'This revision cannot be approved again or is no longer current.'),el('code','review-hash',revision));root.append(foot)}
}
export function renderReviewRoute(app:HTMLElement,components:Component[],previewFor:(c:Component)=>Preview,currentFingerprint:string){
 const params=new URLSearchParams(location.search);const review=params.get('review'),focus=params.get('focus')
 if(!review&&!focus)return false
 app.replaceChildren();app.className='review-mode';const embedded=params.get('embed')==='1'
 const root=el('main','review-root'+(embedded?' review-embedded':''));app.append(root)
 if(!embedded){const nav=el('nav','review-nav');nav.append(anchor('← All components','./'),button('Theme',()=>document.documentElement.classList.toggle('dark')));root.append(nav)}
 if(review){renderComparison(root,review,currentFingerprint,params.get('revision')).catch(e=>root.append(el('p','review-error',String(e))));return true}
 const selected=(focus??'').split(',').filter(Boolean)
 if(!embedded){const head=el('header','review-heading');head.append(el('div','review-eyebrow','Component review'),el('h1','','Interaction & specification'),el('p','muted','Try the component, change props and inspect the registered behavior. Platform results are for registered tests, not proof of native appearance.'));root.append(head)}
 for(const id of selected){const component=components.find(c=>c.id===id);if(component)root.append(focusCard(component,previewFor(component),params.get('variant')??undefined,embedded));else root.append(el('p','review-error','Component not present in this version: '+id))}
 return true
}
