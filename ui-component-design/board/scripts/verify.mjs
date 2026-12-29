import {spawnSync} from 'node:child_process'
import {readFile,rm,mkdir,open,realpath} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {board,generate,writeAtomicJSON} from './registry.mjs'
import {webEvidence,swiftEvidence,validateSwiftTarget} from './evidence.mjs'
const generated=join(board,'.generated')
await mkdir(generated,{recursive:true})
const lock=join(generated,'verify.lock')
let handle
try{handle=await open(lock,'wx')}catch(e){if(e.code==='EEXIST')throw Error('Verification already running; if interrupted, remove .generated/verify.lock after confirming it stopped');throw e}
const read=async p=>{try{return JSON.parse(await readFile(p,'utf8'))}catch{return null}}
const run=(command,args,options={})=>spawnSync(command,args,{cwd:board,stdio:'inherit',timeout:180000,...options})
try{
 const before=await generate()
 const config=JSON.parse(await readFile(join(board,'board.config.json'),'utf8'))
 const project=await realpath(resolve(board,config.projectRoot))
 const output=join(board,'.generated/vitest.json'),browserOutput=join(board,'.generated/browser.json')
 await Promise.all([rm(output,{force:true}),rm(browserOutput,{force:true})])
 const unit=run(process.execPath,[join(board,'node_modules/vitest/vitest.mjs'),'run','--reporter=json','--outputFile='+output])
 const typecheck=run(process.execPath,[join(board,'node_modules/typescript/bin/tsc'),'--noEmit'])
 const build=run(process.execPath,[join(board,'node_modules/vite/bin/vite.js'),'build'])
 const browser=build.status===0?run(process.execPath,[join(board,'scripts/browser-check.mjs')]):null
 const [report,browserReport]=await Promise.all([read(output),read(browserOutput)])
 const entries={},swiftEnabled=process.argv.includes('--swift')
 async function native(component,platform,impl){
  const v=impl.verification
  const unsuccessful=(status,detail)=>({runner:v?.runner??null,scope:v?.scope??null,status,detail})
  if(!swiftEnabled||!v)return unsuccessful('not_run','No native runner configured or --swift not requested')
  if(!impl.hash)return unsuccessful('error','Missing implementation inputs')
  const packageRoot=resolve(project,v.package),key=createHash('sha256').update(v.package).digest('hex').slice(0,16)
  const scratch=join(board,'.swift-build',key),output=join(generated,'swift-'+component.id+'-'+platform.replace(/[^a-zA-Z0-9-]/g,'_')+'.xml')
  await rm(output,{force:true})
  const describe=run('swift',['package','--package-path',packageRoot,'--scratch-path',scratch,'describe','--type','json'],{stdio:['ignore','pipe','pipe'],encoding:'utf8',maxBuffer:10*1024*1024})
  if(describe.error||describe.status!==0)return unsuccessful('error','Swift package describe failed: '+(describe.error?.message??describe.stderr??'unknown error'))
  try{validateSwiftTarget({impl,project,description:JSON.parse(describe.stdout)})}catch(e){return unsuccessful('error',e.message)}
  // Fixed runner, no shell or free-form manifest commands. Run the whole declared Swift Testing module.
  const test=run('swift',['test','--package-path',packageRoot,'--scratch-path',scratch,'--disable-xctest','--filter','^'+v.testTarget+'[./]','--xunit-output',output])
  let xml
  try{xml=await readFile(output,'utf8')}catch{}
  return swiftEvidence({impl,xml,run:test})
 }
 for(const component of before.components){
  entries[component.id]={}
  for(const [platform,impl] of Object.entries(component.implementations)){
   const result=platform==='web'?webEvidence({impl,id:component.id,project,report,browserReport,unit,browser,typecheck,build}):await native(component,platform,impl)
   entries[component.id][platform]={hash:impl.hash,...result}
  }
 }
 const after=await generate(),changed=after.sourceFingerprint!==before.sourceFingerprint
 for(const component of before.components)for(const [platform,impl] of Object.entries(component.implementations)){
  const current=after.components.find(c=>c.id===component.id)?.implementations[platform]
  if(changed||!impl.hash||!current||current.hash!==impl.hash)entries[component.id][platform]={hash:impl.hash,runner:impl.verification?.runner??null,scope:impl.verification?.scope??null,status:'error',detail:'Inputs missing or changed during verification'}
 }
 const evidence={schemaVersion:2,sourceFingerprint:before.sourceFingerprint,entries,checkedAt:new Date().toISOString()}
 const reportPath=join(generated,'report.json')
 await writeAtomicJSON(reportPath,evidence)
 await generate()
 // Rebuild after evidence is written so static board displays this run's statuses.
 const finalBuild=run(process.execPath,[join(board,'node_modules/vite/bin/vite.js'),'build'])
 const finalIndex=await generate(),changedAfterBuild=finalIndex.sourceFingerprint!==before.sourceFingerprint
 if(changedAfterBuild||finalBuild.status!==0){
  for(const componentEntries of Object.values(entries))for(const entry of Object.values(componentEntries)){entry.status='error';entry.detail='Inputs changed or final build failed'}
  await writeAtomicJSON(reportPath,evidence)
  await generate()
 }
 const required=before.components.flatMap(c=>Object.entries(c.implementations).filter(([p])=>p==='web'||swiftEnabled).map(([p])=>entries[c.id][p]))
 if(unit.status!==0||typecheck.status!==0||build.status!==0||browser?.status!==0||finalBuild.status!==0||changed||changedAfterBuild||required.some(e=>e.status!=='passed'))process.exitCode=1
}finally{await handle.close();await rm(lock,{force:true})}
