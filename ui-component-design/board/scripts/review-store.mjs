import {createHash,randomUUID} from 'node:crypto'
import {readFile,writeFile,readdir,mkdir,lstat,rename,rm,mkdtemp,cp,link,realpath} from 'node:fs/promises'
import {join,relative,dirname} from 'node:path'
import {generate} from './registry.mjs'

const idPattern=/^[-a-z0-9]+$/, hashPattern=/^[a-f0-9]{64}$/
const reservedPublic=new Set(['reviews','review-snapshots','review-revisions'])
export function validId(id){if(typeof id!=='string'||!idPattern.test(id))throw Error('Invalid ID: '+id);return id}
export function validHash(hash){if(typeof hash!=='string'||!hashPattern.test(hash))throw Error('Invalid hash');return hash}
const read=async p=>JSON.parse(await readFile(p,'utf8'))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
async function writeAtomic(path,value){
 await mkdir(dirname(path),{recursive:true})
 const tmp=path+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});await rename(tmp,path)}finally{await rm(tmp,{force:true})}
}
// A single board lock also prevents different review IDs from racing builds of the shared registry.
// Fail closed instead of deleting another process's lock when its liveness is uncertain.
async function withReviewLock(root,fn){
 const dir=join(root,'.generated','review-write.lock');await mkdir(dirname(dir),{recursive:true})
 try{await mkdir(dir)}catch(e){if(e.code==='EEXIST')throw Error('Review mutation already in progress; retry after it finishes. A crashed process may require manual lock recovery.');throw e}
 try{await writeFile(join(dir,'owner.json'),JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()})+'\n');return await fn()}
 finally{await rm(dir,{recursive:true,force:true})}
}
export function parseTargets(args,index,{allowMissing=false}={}){
 const targets=args.map(arg=>{if(typeof arg!=='string')throw Error('Missing target');const i=arg.indexOf(':');return i<0?{id:validId(arg)}:{id:validId(arg.slice(0,i)),variant:arg.slice(i+1)}})
 if(!targets.length||new Set(targets.map(t=>t.id+'\0'+(t.variant??''))).size!==targets.length)throw Error('Specify unique component targets')
 for(const target of targets){const c=index.components.find(c=>c.id===target.id);if(!c){if(allowMissing)continue;throw Error('Unknown component: '+target.id)}if(target.variant!==undefined&&!c.variants.some(v=>v.name===target.variant)&&!(target.variant==='Default'&&!c.variants.length))throw Error('Unknown variant: '+target.variant)}
 return targets
}
function validateTargets(targets){if(!Array.isArray(targets)||!targets.length)throw Error('Invalid targets');const keys=new Set();for(const t of targets){validId(t?.id);if(t.variant!==undefined&&(typeof t.variant!=='string'||!t.variant))throw Error('Invalid variant');const key=t.id+'\0'+(t.variant??'');if(keys.has(key))throw Error('Duplicate target');keys.add(key)}}
function validateVersion(v){validHash(v?.hash);validHash(v?.sourceFingerprint);if(typeof v.capturedAt!=='string'||!Number.isFinite(Date.parse(v.capturedAt)))throw Error('Invalid timestamp');validateTargets(v.targets)}
export function validateReview(r,id){
 if(!r||![1,2].includes(r.schemaVersion)||r.id!==id||typeof r.title!=='string'||!Array.isArray(r.checks)||r.checks.some(c=>typeof c!=='string'))throw Error('Invalid review: '+id)
 validateTargets(r.targets)
 for(const v of [r.baseline,r.candidate])if(v!==null)validateVersion(v)
 if(r.summary!==undefined&&typeof r.summary!=='string')throw Error('Invalid review summary')
 if(r.revisionHash!==undefined&&r.revisionHash!==null)validHash(r.revisionHash)
 return r
}
export const reviewPath=(root,id)=>join(root,'public','reviews',validId(id)+'.json')
export const snapshotPath=(root,hash)=>join(root,'public','review-snapshots',validHash(hash))
export const revisionPath=(root,hash)=>join(root,'public','review-revisions',validHash(hash)+'.json')
export function envelope(r){
 return {schemaVersion:2,id:r.id,title:r.title,targets:r.targets,checks:r.checks,baseline:r.baseline,candidate:r.candidate,...(r.summary!==undefined?{summary:r.summary}:{})}
}
export async function publishRevision(root,r){
 const data=canonical(envelope(r))+'\n',hash=sha(data),path=revisionPath(root,hash)
 await mkdir(dirname(path),{recursive:true})
 const temp=path+'.'+randomUUID()+'.tmp'
 try{
  await writeFile(temp,data,{flag:'wx'})
  try{await link(temp,path)}catch(e){if(e.code!=='EEXIST')throw e;if(await readFile(path,'utf8')!==data)throw Error('Existing revision is corrupt')}
 }finally{await rm(temp,{force:true})}
 return hash
}
export async function readRevision(root,hash,id){
 const bytes=await readFile(revisionPath(root,hash))
 if(sha(bytes)!==hash)throw Error('Review revision content changed')
 const r=validateReview(JSON.parse(bytes.toString('utf8')),id)
 if(r.schemaVersion!==2||!r.candidate||canonical(r)!==canonical(envelope(r)))throw Error('Invalid immutable revision')
 return r
}
export async function digestDirectory(root){
 if(!(await lstat(root)).isDirectory())throw Error('Snapshot must be a real directory')
 const hash=createHash('sha256')
 async function walk(dir){for(const name of (await readdir(dir)).sort()){const p=join(dir,name),s=await lstat(p);if(s.isSymbolicLink())throw Error('Symlink in snapshot');if(s.isDirectory())await walk(p);else if(s.isFile()){const data=await readFile(p);hash.update(JSON.stringify([relative(root,p).split('\\').join('/'),data.length])).update(data)}else throw Error('Unsupported snapshot entry')}}
 await walk(root);return hash.digest('hex')
}
export async function snapshot(root,targets,buildSnapshot){
 const index=await generate(root)
 const temp=await mkdtemp(join(root,'.generated/snapshot-'))
 try{
  await buildSnapshot(root,temp)
  if(canonical(await generate(root))!==canonical(index))throw Error('Source or verification evidence changed while capturing; repeat')
  const hash=await digestDirectory(temp),destination=snapshotPath(root,hash)
  await mkdir(dirname(destination),{recursive:true})
  try{await rename(temp,destination)}catch(e){if(!['EEXIST','ENOTEMPTY'].includes(e.code))throw e;if(await digestDirectory(destination)!==hash)throw Error('Existing snapshot is corrupt')}
  return {hash,sourceFingerprint:index.sourceFingerprint,capturedAt:new Date().toISOString(),targets,specifications:index.components.filter(c=>targets.some(t=>t.id===c.id))}
 }finally{await rm(temp,{recursive:true,force:true})}
}
export async function readReview(root,id){return validateReview(await read(reviewPath(root,id)),id)}
export async function startReview(root,id,targets,title,checks,buildSnapshot,{newFeature=false}={}){
 validId(id);return withReviewLock(root,async()=>{
  try{await readFile(reviewPath(root,id));throw Error('Review already exists: '+id)}catch(e){if(e.code!=='ENOENT')throw e}
  const baseline=newFeature?null:await snapshot(root,targets,buildSnapshot)
  const r={schemaVersion:2,id,title,targets,checks,baseline,candidate:null,revisionHash:null}
  validateReview(r,id);await writeAtomic(reviewPath(root,id),r);return r
 })
}
export async function captureCandidate(root,id,buildSnapshot,{summary}={}){
 return withReviewLock(root,async()=>{
  const r=await readReview(root,id),original=canonical(r),index=await generate(root)
  parseTargets(r.targets.map(t=>t.id+(t.variant!==undefined?':'+t.variant:'')),index)
  r.schemaVersion=2
  if(summary!==undefined)r.summary=summary;else delete r.summary
  r.candidate=await snapshot(root,r.targets,buildSnapshot)
  r.revisionHash=await publishRevision(root,r)
  if(canonical(await readReview(root,id))!==original)throw Error('Review metadata changed during capture; retry')
  await writeAtomic(reviewPath(root,id),r);return r
 })
}
export async function approveCandidate(root,id,expectedRevisionHash){
 validHash(expectedRevisionHash);return withReviewLock(root,async()=>{
  const r=await readReview(root,id),original=canonical(r),candidate=r.candidate
  if(r.schemaVersion!==2||!candidate||r.revisionHash!==expectedRevisionHash)throw Error('Candidate does not match the explicitly approved review revision')
  const frozen=await readRevision(root,expectedRevisionHash,id)
  if(canonical(frozen)!==canonical(envelope(r)))throw Error('Review scope or candidate changed; capture a new revision')
  if((await generate(root)).sourceFingerprint!==candidate.sourceFingerprint)throw Error('Current source changed; capture and review a new candidate')
  for(const version of [r.baseline,candidate])if(version&&await digestDirectory(snapshotPath(root,version.hash))!==version.hash)throw Error('Snapshot content changed')
  if((await generate(root)).sourceFingerprint!==candidate.sourceFingerprint)throw Error('Current source changed during approval')
  if(canonical(await readReview(root,id))!==original)throw Error('Review metadata changed during approval')
  r.baseline=candidate;r.candidate=null;r.revisionHash=null;r.approval={hash:candidate.hash,revisionHash:expectedRevisionHash,approvedAt:new Date().toISOString()}
  await writeAtomic(reviewPath(root,id),r);return r
 })
}
// Use regular Vite public handling with a staged copy that excludes review history.
async function stagePublic(root,temp){
 const pub=join(root,'public'),assets=[]
 async function walk(dir,prefix=''){
  for(const name of (await readdir(dir)).sort()){
   if(!prefix&&reservedPublic.has(name))continue
   const p=join(dir,name),rel=prefix?prefix+'/'+name:name,s=await lstat(p)
   if(s.isSymbolicLink())throw Error('Symlink in public assets: '+rel)
   if(s.isDirectory()){await mkdir(join(temp,rel),{recursive:true});await walk(p,rel)}
   else if(s.isFile()){await cp(p,join(temp,rel));assets.push(rel)}
   else throw Error('Unsupported public asset: '+rel)
  }
 }
 let stat;try{stat=await lstat(pub)}catch(e){if(e.code!=='ENOENT')throw e;return assets}
 if(!stat.isDirectory())throw Error('public must be a real directory');await walk(pub);return assets
}
async function validateAssetReferences(outDir,assetPaths){
 // Vite rewrites static HTML/CSS URLs; JS runtime strings are not automatically rewritten.
 // Detect known absolute public paths in the emitted assets and reject rather than show live assets.
 async function walk(dir){
  for(const name of await readdir(dir)){
   const p=join(dir,name),s=await lstat(p);if(s.isDirectory()){await walk(p);continue}
   const rel=relative(outDir,p).split('\\').join('/')
   if(assetPaths.includes(rel)||!/[.](js|mjs|css|html)$/.test(name))continue
   const text=await readFile(p,'utf8')
   for(const asset of assetPaths){
    const escaped=asset.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
    const pattern=new RegExp('(?:["\\\'\x60(])/'+escaped+'(?=[?&#"\\\'\x60)])')
    if(pattern.test(text))throw Error('Snapshot contains root-relative public asset /'+asset+'; import it or use publicAsset("'+asset+'")')
   }
  }
 }
 await walk(outDir)
}
export async function buildSnapshot(root,outDir){
 root=await realpath(root);outDir=await realpath(outDir)
 const {build}=await import('vite'),pub=await mkdtemp(join(root,'.generated/snapshot-public-'))
 try{
  const assets=await stagePublic(root,pub)
  await build({root,base:'./',publicDir:pub,logLevel:'warn',build:{outDir,emptyOutDir:true}})
  await validateAssetReferences(outDir,assets)
  // Frozen previews are offline examples, not arbitrary browser clients.
  const html=join(outDir,'index.html'),body=await readFile(html,'utf8')
  const csp='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; font-src \'self\' data:; media-src \'self\' data: blob:; connect-src \'none\'; frame-src \'none\'; base-uri \'none\'; form-action \'none\'">'
  if(!/<head(?:\s[^>]*)?>/i.test(body))throw Error('Snapshot index.html is missing head')
  await writeFile(html,body.replace(/<head(?:\s[^>]*)?>/i,tag=>tag+'\n'+csp))
 }finally{await rm(pub,{recursive:true,force:true})}
}
export function boardURL(params){const base=new URL(process.env.BOARD_URL??'http://127.0.0.1:5173/');if(base.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(base.hostname))throw Error('BOARD_URL must be a loopback HTTP URL');base.search=new URLSearchParams(params).toString();return base.href}
export const reviewURL=(id,revision)=>boardURL({review:validId(id),...(revision?{revision:validHash(revision)}:{})})
