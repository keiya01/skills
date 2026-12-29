import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, mkdir, readdir, lstat, realpath, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {validateRunner,evidenceMatches} from './evidence.mjs'
export const board = fileURLToPath(new URL('../',import.meta.url))
const read = async p => JSON.parse(await readFile(p,'utf8'))
const inside = (root,path) => {const rel=relative(root,path);return rel!== '..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel)}
async function safe(root,path) {
  if(typeof path!=='string'||!path||isAbsolute(path)||path.split(/[\\/]/).includes('..')) throw Error('Invalid relative path: '+path)
  const p=resolve(root,path)
  if(!inside(root,p)||await realpath(p)!==p)throw Error('Path escapes root: '+path)
  return p
}
const ignored=new Set(['node_modules','.git','.generated','dist','.swift-build','.build'])
async function files(root,ref) {
  const p=await safe(root,ref.path);const stat=await lstat(p)
  if(ref.kind==='file'&&!stat.isFile()||ref.kind==='directory'&&!stat.isDirectory()||!['file','directory'].includes(ref.kind))throw Error('Invalid reference: '+ref.path)
  if(ref.entry){if(ref.kind!=='directory')throw Error('Entry requires directory');const e=await safe(p,ref.entry);if(!(await lstat(e)).isFile())throw Error('Entry must be a file')}
  async function walk(path) {
    const s=await lstat(path);if(s.isSymbolicLink())throw Error('Symlinks not supported: '+path)
    if(s.isFile())return [path]
    const results=[]
    for(const name of (await readdir(path)).sort())if(!ignored.has(name))results.push(...await walk(join(path,name)))
    return results
  }
  return walk(p)
}
// Exclude only the board-owned history directories at public/ root. Hash every normal asset.
export async function publicAssetFiles(root){
  const pub=join(root,'public'),excluded=new Set(['reviews','review-snapshots','review-revisions'])
  let names
  try{if((await lstat(pub)).isSymbolicLink())throw Error('Symlink public directory');names=await readdir(pub)}catch(e){if(e.code==='ENOENT')return [];throw e}
  const assets=[]
  async function walk(p){
    const stat=await lstat(p)
    if(stat.isSymbolicLink())throw Error('Symlink public asset: '+relative(pub,p))
    if(stat.isFile()){assets.push(p);return}
    if(!stat.isDirectory())throw Error('Unsupported public asset: '+relative(pub,p))
    for(const name of (await readdir(p)).sort())await walk(join(p,name))
  }
  for(const name of names.sort())if(!excluded.has(name))await walk(join(pub,name))
  return assets
}
export async function writeAtomicJSON(path,value){
  const temp=path+'.'+process.pid+'.'+randomUUID()+'.tmp'
  try{await writeFile(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});await rename(temp,path)}finally{await rm(temp,{force:true})}
}
const hashFiles=async (root,paths,hash)=>{for(const p of [...new Set(paths)].sort()){const bytes=await readFile(p);hash.update(JSON.stringify([relative(root,p),bytes.length])).update(bytes)}}
function validateProps(m){
  if(!m.props||!Array.isArray(m.variants))throw Error('Missing props or variants: '+m.id)
  const valid=(p,v)=>p.type==='enum'?Array.isArray(p.options)&&p.options.includes(v):p.type==='number'?typeof v==='number'&&Number.isFinite(v)&&(p.min===undefined||v>=p.min)&&(p.max===undefined||v<=p.max):['boolean','string'].includes(p.type)&&typeof v===p.type
  for(const p of Object.values(m.props))if(!valid(p,p.default))throw Error('Invalid prop default: '+m.id)
  for(const variant of m.variants)for(const [name,v] of Object.entries(variant.props ?? {}))if(!m.props[name]||!valid(m.props[name],v))throw Error('Invalid variant prop: '+m.id+'/'+name)
}
export async function generate(root=board){
  root=await realpath(root)
  const config=await read(join(root,'board.config.json'))
  if(config.schemaVersion!==1)throw Error('Unsupported config')
  const project=await realpath(resolve(root,config.projectRoot))
  if(!inside(project,await realpath(root)))throw Error('Board must be inside projectRoot')
  let report
  try{report=await read(join(root,'.generated/report.json'))}catch{}
  const assets=await publicAssetFiles(root)
  const internal=await files(root,{kind:'directory',path:'src'})
  const verificationInputs=['package.json','package-lock.json','tsconfig.json','vite.config.ts','board.config.json','scripts/registry.mjs','scripts/evidence.mjs','scripts/verify.mjs','scripts/browser-check.mjs'].map(p=>join(root,p))
  const components=[]
  for(const dir of (await readdir(join(root,'components'),{withFileTypes:true})).filter(e=>e.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name))){
    const p=join(root,'components',dir.name,'component.json'),m=await read(p)
    if(m.schemaVersion!==1||m.id!==dir.name||!/^[-a-z0-9]+$/.test(m.id)||!m.group||!m.name)throw Error('Bad manifest: '+p)
    validateProps(m)
    const preview=await safe(root,m.preview)
    if(!(await lstat(preview)).isFile())throw Error('Missing preview')
    const common=[p,preview,join(root,'tokens.json')]
    let contractData=null
    if(m.contract){const cp=await safe(root,join('components',dir.name,m.contract));const data=await read(cp);if(data.schemaVersion!==1||data.componentId!==m.id||!Array.isArray(data.cases)||new Set(data.cases.map(c=>c.id)).size!==data.cases.length||data.cases.some(c=>!c.id||!c.initial||!Array.isArray(c.actions)||!c.expected))throw Error('Bad contract: '+m.id);common.push(cp);contractData=data}
    const implementations={}
    for(const [platform,impl] of Object.entries(m.implementations??{})){
      if(!Array.isArray(impl.source)||!Array.isArray(impl.tests)||impl.testSupport!==undefined&&!Array.isArray(impl.testSupport))throw Error('Source/tests/testSupport must be arrays')
      const verification=validateRunner(impl.verification,m.id,platform)
      let source,tests,support
      try{
        source=(await Promise.all(impl.source.map(r=>files(project,r)))).flat()
        tests=(await Promise.all(impl.tests.map(r=>files(project,r)))).flat()
        support=(await Promise.all((impl.testSupport??[]).map(r=>files(project,r)))).flat()
        if(verification?.runner==='swift-package'){
          const packageRoot=await safe(project,verification.package)
          if(!(await lstat(packageRoot)).isDirectory())throw Error('Swift package path must be a directory')
          const manifest=await safe(project,relative(project,join(packageRoot,'Package.swift')))
          if(![...source,...support].includes(manifest))throw Error('Register Swift Package.swift in source or testSupport')
          const lock=join(packageRoot,'Package.resolved')
          try{await lstat(lock);if(![...source,...support].includes(lock))throw Error('Register Swift Package.resolved in source or testSupport')}catch(e){if(e.code!=='ENOENT')throw e}
        }
      }catch(e){if(e.code!=='ENOENT')throw e;implementations[platform]={...impl,hash:null,status:'missing',sourceFiles:[],testFiles:[],testSupportFiles:[]};continue}
      const testFiles=[...new Set(tests.map(t=>relative(project,t)))].sort()
      const sourceFiles=[...new Set(source.map(t=>relative(project,t)))].sort()
      const testSupportFiles=[...new Set(support.map(t=>relative(project,t)))].sort()
      if(testFiles.some(t=>testSupportFiles.includes(t)))throw Error('Runnable tests and support must be distinct')
      const hash=createHash('sha256')
      await hashFiles(root,[...common,...verificationInputs,...(platform==='web'?[...internal,...assets,join(root,'index.html')]:[])],hash);await hashFiles(project,[...source,...tests,...support],hash)
      const digest=hash.digest('hex')
      const evidence=report?.schemaVersion===2?report.entries?.[m.id]?.[platform]:null
      const resolvedImpl={...impl,verification,hash:digest,sourceFiles,testFiles,testSupportFiles}
      const status=!source.length?'not_implemented':!verification||!evidence?'not_run':evidence.hash!==digest?'stale':!evidenceMatches(resolvedImpl,m.id,evidence)?'error':(['passed','failed','error','not_run'].includes(evidence.status)?evidence.status:'error')
      implementations[platform]={...resolvedImpl,status,...(evidence&&evidence.hash===digest&&evidenceMatches(resolvedImpl,m.id,evidence)?{evidence}: {})}
    }
    components.push({...m,contractData,implementations})
  }
  const sourceHash=createHash('sha256')
  await hashFiles(root,[...internal,...assets,...await files(root,{kind:'directory',path:'components'}),...await files(root,{kind:'directory',path:'scripts'}),...await files(root,{kind:'directory',path:'tests'}),join(root,'board-layout.json'),join(root,'board.config.json'),join(root,'tokens.json'),join(root,'index.html'),join(root,'package.json'),join(root,'package-lock.json'),join(root,'vite.config.ts'),join(root,'tsconfig.json')],sourceHash)
  sourceHash.update(JSON.stringify(components.map(c=>[c.id,Object.entries(c.implementations).map(([p,i])=>[p,i.hash])])))
  const index={schemaVersion:1,title:config.title,sourceFingerprint:sourceHash.digest('hex'),components}
  await mkdir(join(root,'.generated'),{recursive:true})
  await writeAtomicJSON(join(root,'.generated/index.json'),index)
  return index
}
if(process.argv[1]&&await realpath(process.argv[1])===await realpath(fileURLToPath(import.meta.url)))await generate()
