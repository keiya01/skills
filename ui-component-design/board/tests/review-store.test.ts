import {test,expect} from 'vitest'
import fc from 'fast-check'
import {mkdtemp,cp,readFile,writeFile,rm,mkdir,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,basename,dirname} from 'node:path'
import {board,generate} from '../scripts/registry.mjs'
import {parseTargets,startReview,captureCandidate,approveCandidate,readReview,readRevision,reviewPath,revisionPath,snapshotPath,reviewURL,snapshot,buildSnapshot} from '../scripts/review-store.mjs'
async function fixture(){const temp=await mkdtemp(join(tmpdir(),'board-review-')),root=join(temp,basename(board));await cp(board,root,{recursive:true,filter:p=>!p.split('/').some(s=>['node_modules','dist','.generated','.swift-build','public'].includes(s))});return root}
const fakeBuilder=async(root:string,out:string)=>writeFile(join(out,'index.html'),await readFile(join(root,'src/main.ts')))
test('preserves and binds both frozen versions, scope and current inputs; rejects stale or corrupted candidates',async()=>{
 const root=await fixture()
 try{
  const index=await generate(root);const targets=parseTargets(['status-filter:Open'],index)
  expect(()=>parseTargets(['status-filter:invalid'],index)).toThrow()
  expect(()=>parseTargets(['../outside'],index)).toThrow()
  const start=await startReview(root,'filter',targets,'Filter',['Check selection'],fakeBuilder)
  expect(start.candidate).toBeNull()
  const old=await readFile(join(snapshotPath(root,start.baseline.hash),'index.html'),'utf8')
  await expect(startReview(root,'filter',targets,'Overwrite',[],fakeBuilder)).rejects.toThrow('already exists')
  const source=join(root,'src/main.ts')
  await writeFile(source,old+'\n// candidate')
  const next=await captureCandidate(root,'filter',fakeBuilder,{summary:'Explain candidate'})
  const revision=next.revisionHash
  expect(next.candidate.hash).not.toBe(start.baseline.hash)
  expect(revision).not.toBe(next.candidate.hash)
  expect(new URL(reviewURL('filter',revision)).searchParams.get('revision')).toBe(revision)
  expect(await readFile(join(snapshotPath(root,start.baseline.hash),'index.html'),'utf8')).toBe(old)
  await expect(approveCandidate(root,'filter',next.candidate.hash)).rejects.toThrow('does not match')
  const path=reviewPath(root,'filter')
  const stored=await readFile(path,'utf8')
  expect((await readRevision(root,revision,'filter')).summary).toBe('Explain candidate')
  expect(next.candidate.specifications[0].id).toBe('status-filter')
  await writeFile(path,JSON.stringify({...next,summary:'Unreviewed replacement'}))
  await expect(approveCandidate(root,'filter',revision)).rejects.toThrow('scope or candidate changed')
  await writeFile(path,stored)
  await writeFile(path,JSON.stringify({...next,targets:[{id:'button'}],checks:['Different check']}))
  await expect(approveCandidate(root,'filter',revision)).rejects.toThrow('scope or candidate changed')
  await writeFile(path,stored)
  const immutable=revisionPath(root,revision),bytes=await readFile(immutable,'utf8')
  await writeFile(immutable,bytes+' ')
  await expect(approveCandidate(root,'filter',revision)).rejects.toThrow('revision content changed')
  await writeFile(immutable,bytes)
  const candidateFile=join(snapshotPath(root,next.candidate.hash),'index.html')
  await writeFile(candidateFile,'corrupt')
  await expect(approveCandidate(root,'filter',revision)).rejects.toThrow('Snapshot content changed')
  await writeFile(candidateFile,old+'\n// candidate')
  await writeFile(source,old+'\n// modified after review')
  await expect(approveCandidate(root,'filter',revision)).rejects.toThrow('Current source changed')
  const newer=await captureCandidate(root,'filter',fakeBuilder)
  expect(newer.revisionHash).not.toBe(revision)
  expect((await readRevision(root,revision,'filter')).candidate.hash).toBe(next.candidate.hash)
  await expect(approveCandidate(root,'filter',revision)).rejects.toThrow('does not match')
  const approved=await approveCandidate(root,'filter',newer.revisionHash)
  expect(approved.baseline.hash).toBe(newer.candidate.hash);expect(approved.candidate).toBeNull()
  expect(approved.approval.revisionHash).toBe(newer.revisionHash)
  await expect(approveCandidate(root,'filter',newer.revisionHash)).rejects.toThrow('does not match')
 }finally{await rm(dirname(root),{recursive:true,force:true})}
},60000)
test('concurrent start/candidate/approve fail closed while a capture holds the board lock',async()=>{
 const root=await fixture()
 let release:()=>void=()=>{}
 let active:Promise<any>|undefined
 try{
  const targets=parseTargets(['status-filter'],await generate(root))
  await startReview(root,'race',targets,'Race',[],fakeBuilder)
  let entered:()=>void=()=>{}
  const begun=new Promise<void>(resolve=>entered=resolve),gate=new Promise<void>(resolve=>release=resolve)
  active=captureCandidate(root,'race',async(r:string,out:string)=>{entered();await gate;await fakeBuilder(r,out)})
  await begun
  await expect(captureCandidate(root,'race',fakeBuilder)).rejects.toThrow('already in progress')
  await expect(startReview(root,'other',targets,'Other',[],fakeBuilder)).rejects.toThrow('already in progress')
  await expect(approveCandidate(root,'race','0'.repeat(64))).rejects.toThrow('already in progress')
  release();const result=await active
  expect((await readReview(root,'race')).revisionHash).toBe(result.revisionHash)
 }finally{release();if(active)await active.catch(()=>{});await rm(dirname(root),{recursive:true,force:true})}
},60000)
test('ordinary public assets are copied, hashed and frozen; review history excluded and absolute asset references rejected',async()=>{
 const root=await fixture()
 try{
  await symlink(join(board,'node_modules'),join(root,'node_modules'),'dir')
  await mkdir(join(root,'public'),{recursive:true})
  const asset=join(root,'public/logo.svg'),red='<svg xmlns="http://www.w3.org/2000/svg"><rect fill="red"/></svg>',blue=red.replace('red','blue')
  await writeFile(asset,red)
  const source=join(root,'src/main.ts'),main=await readFile(source,'utf8')
  await writeFile(source,main+'\nimport {publicAsset} from "./controls"; document.body.dataset.exampleAsset=publicAsset("logo.svg")')
  const targets=parseTargets(['status-filter'],await generate(root))
  const before=await snapshot(root,targets,buildSnapshot)
  expect(await readFile(join(snapshotPath(root,before.hash),'logo.svg'),'utf8')).toBe(red)
  await writeFile(asset,blue)
  const after=await snapshot(root,targets,buildSnapshot)
  expect(after.hash).not.toBe(before.hash)
  expect(after.sourceFingerprint).not.toBe(before.sourceFingerprint)
  expect(await readFile(join(snapshotPath(root,before.hash),'logo.svg'),'utf8')).toBe(red)
  expect(await readFile(join(snapshotPath(root,after.hash),'logo.svg'),'utf8')).toBe(blue)
  await expect(readFile(join(snapshotPath(root,after.hash),'review-snapshots',before.hash,'index.html'))).rejects.toMatchObject({code:'ENOENT'})
  await writeFile(source,main+'\ndocument.body.dataset.exampleAsset="/logo.svg"')
  await expect(snapshot(root,targets,buildSnapshot)).rejects.toThrow('root-relative public asset')
 }finally{await rm(dirname(root),{recursive:true,force:true})}
},60000)
test('unknown targets are rejected by default and accepted only for new-feature reference',()=>{const index={components:[{id:'known',variants:[{name:'Default'}]}]};fc.assert(fc.property(fc.stringMatching(/^[a-z0-9-]{1,20}$/).filter(s=>s!=='known'),id=>{expect(()=>parseTargets([id],index)).toThrow();expect(parseTargets([id],index,{allowMissing:true})).toEqual([{id}])}),{numRuns:100})})
