#!/usr/bin/env node
import {spawnSync} from 'node:child_process'
import {readFile,writeFile,rename} from 'node:fs/promises'
import {join} from 'node:path'
import {board,generate} from './registry.mjs'
import {validId,parseTargets,startReview,captureCandidate,approveCandidate,readReview,buildSnapshot,reviewURL,boardURL} from './review-store.mjs'
const output=value=>console.log(JSON.stringify(value,null,2))
const [command,...args]=process.argv.slice(2)
const help=`board list [query]
board inspect <component>
board link <component[:variant]>
board layout [set component|group <id> <x> <y>]
board verify [component] [--swift]  (runs the complete registered suite)
board capture <component[:variant]>  (local PNG in .generated)
board review start <review-id> <component[:variant]>... [--title "Title"] [--check "Action to check"]... [--new]
board review candidate <review-id> [--summary "User-facing changes"]
board review show <review-id>
board review approve <review-id> <exact-review-revision-hash>`
function option(args,name){const i=args.indexOf(name);if(i<0)return null;if(i===args.length-1)throw Error('Missing value for '+name);return args.splice(i,2)[1]}
function requireComponent(index,id){const c=index.components.find(c=>c.id===id);if(!c)throw Error('Unknown component: '+id);return c}
const link=target=>{const q=new URLSearchParams({focus:target.id});if(target.variant!==undefined)q.set('variant',target.variant);return boardURL(q)}
try{
 if(!command||['help','--help','-h'].includes(command)){console.log(help);process.exit(0)}
 const index=await generate()
 switch(command){
 case 'list': {const q=args.join(' ').toLowerCase();output(index.components.filter(c=>[c.id,c.name,c.group,c.feature,c.description,...Object.keys(c.implementations),...Object.values(c.implementations).map(i=>i.status)].some(s=>String(s??'').toLowerCase().includes(q))).map(c=>({id:c.id,name:c.name,group:c.group,variants:c.variants.map(v=>v.name),platforms:Object.fromEntries(Object.entries(c.implementations).map(([p,i])=>[p,i.status])),url:link({id:c.id})})));break}
 case 'inspect':{const c=requireComponent(index,args[0]);output({...c,sourceFingerprint:index.sourceFingerprint,url:link({id:c.id})});break}
 case 'link':{const [target]=parseTargets([args[0]],index);output({target,url:link(target)});break}
 case 'layout':{
  const path=join(board,'board-layout.json'),layout=JSON.parse(await readFile(path,'utf8'))
  if(args.length){
   const [sub,kind,id,x,y]=args;if(sub!=='set'||!['group','component'].includes(kind)||!id||!Number.isFinite(Number(x))||!Number.isFinite(Number(y)))throw Error('Use layout set component|group <id> <x> <y>')
   if(kind==='component')requireComponent(index,id);else if(!index.components.some(c=>c.group===id))throw Error('Unknown group: '+id)
   if(Math.abs(Number(x))>1e6||Math.abs(Number(y))>1e6)throw Error('Coordinate out of bounds')
   const map=kind==='component'?layout.components:layout.groups;Object.defineProperty(map,id,{value:{x:Number(x),y:Number(y)},enumerable:true,configurable:true,writable:true})
   const tmp=path+'.'+process.pid+'.tmp';await writeFile(tmp,JSON.stringify(layout,null,2)+'\n');await rename(tmp,path)
  }output({layout,scope:'versioned board layout; positions not listed use automatic layout. Export the current browser layout to capture interactive moves.'});break}
 case 'verify':{
  const id=args.find(a=>a!=='--swift');if(id)requireComponent(index,id)
  const result=spawnSync(process.execPath,[join(board,'scripts/verify.mjs'),...(args.includes('--swift')?['--swift']:[])],{cwd:board,stdio:'inherit'})
  const refreshed=await generate();if(id)output(requireComponent(refreshed,id));process.exitCode=result.status??1;break}
 case 'capture':{
  const [target]=parseTargets([args[0]],index)
  const {capture}=await import('./capture.mjs');output(await capture(board,target));break}
 case 'review':{
  const [sub,id,...rest]=args;validId(id);let review
  if(sub==='start'){
   const title=option(rest,'--title')??id.replaceAll('-',' '),checks=[];let check;while((check=option(rest,'--check'))!==null)checks.push(check)
   const newFeature=rest.includes('--new');if(newFeature)rest.splice(rest.indexOf('--new'),1)
   const targets=parseTargets(rest,index,{allowMissing:newFeature});review=await startReview(board,id,targets,title,checks,buildSnapshot,{newFeature})
  }else if(sub==='candidate')review=await captureCandidate(board,id,buildSnapshot,{summary:option(rest,'--summary')??undefined})
  else if(sub==='show')review=await readReview(board,id)
  else if(sub==='approve')review=await approveCandidate(board,id,rest[0])
  else throw Error('Unknown review command')
  output({...review,url:reviewURL(id,review.revisionHash)});break}
 default:throw Error('Unknown command: '+command+'\n'+help)
 }
}catch(e){console.error(e.message);process.exitCode=1}
