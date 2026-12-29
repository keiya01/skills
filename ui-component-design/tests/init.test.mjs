import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,cp,mkdir,writeFile,readFile,stat,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
const board=fileURLToPath(new URL('../board/',import.meta.url))
test('starter excludes Swift caches and review history and remaps the generic model package',async()=>{
 const root=await mkdtemp(join(tmpdir(),'board-init-'))
 try {
  const template=join(root,'skill','board')
  const excluded=new Set(['node_modules','dist','.generated','.swift-build','.build','public'])
  await cp(board,template,{recursive:true,filter:p=>!p.split('/').some(s=>excluded.has(s))})
  await mkdir(join(root,'skill','scripts'),{recursive:true})
  await cp(fileURLToPath(new URL('../scripts/init.mjs',import.meta.url)),join(root,'skill','scripts','init.mjs'))
  const unwanted=['examples/swift/.build','public/reviews','public/review-snapshots','public/review-revisions']
  for(const path of unwanted){await mkdir(join(template,path),{recursive:true});await writeFile(join(template,path,'marker'),'do not copy')}
  const dest=join(root,'project','design-system')
  execFileSync(process.execPath,[join(root,'skill','scripts','init.mjs'),dest])
  for(const path of unwanted)await assert.rejects(stat(join(dest,path)),{code:'ENOENT'})
  const manifest=JSON.parse(await readFile(join(dest,'components/status-filter/component.json'),'utf8'))
  assert.equal(manifest.implementations.ios.verification.package,'design-system/examples/swift')
  assert.ok(manifest.implementations.ios.source.some(ref=>ref.path==='design-system/examples/swift/Package.swift'))
 }finally{await rm(root,{recursive:true,force:true})}
})
