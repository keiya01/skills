import {test,expect} from 'vitest'
import {mkdtemp,cp,readFile,writeFile,rm,rename,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,basename} from 'node:path'
import {board,generate} from '../scripts/registry.mjs'
test('registry validates file and directory refs, invalidates stale evidence and exposes missing sources',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'ui-board-registry-')),root=join(temp,basename(board))
 try{
  await cp(board,root,{recursive:true,filter:p=>!p.split('/').some(x=>['node_modules','dist','.generated','.swift-build','.build','public'].includes(x))})
  const index=await generate(root),filter=index.components.find(c=>c.id==='status-filter')!
  expect(filter.implementations.ios.source[0].kind).toBe('directory')
  expect(filter.implementations.web.status).toBe('not_run')
  await writeFile(join(root,'.generated/report.json'),JSON.stringify({schemaVersion:1,entries:{'status-filter':{web:{hash:filter.implementations.web.hash,status:'passed'}}}}))
  expect((await generate(root)).components.find(c=>c.id==='status-filter')!.implementations.web.status).toBe('not_run')
  await writeFile(join(root,'.generated/report.json'),JSON.stringify({schemaVersion:2,entries:{'status-filter':{
    web:{hash:filter.implementations.web.hash,status:'passed',runner:'vitest-browser',scope:'preview',executedFiles:filter.implementations.web.testFiles,browserCheck:'status-filter'},
    ios:{hash:filter.implementations.ios.hash,status:'passed',runner:'swift-package',scope:'model',executedFiles:filter.implementations.ios.testFiles,executedIds:['FilterModelTests.portableCases()'],testTarget:'FilterModelTests'}
  }}}))
  expect((await generate(root)).components.find(c=>c.id==='status-filter')!.implementations.web.status).toBe('passed')
  expect((await generate(root)).components.find(c=>c.id==='status-filter')!.implementations.ios.status).toBe('passed')
  const packageFile=join(root,'examples/swift/Package.swift')
  await writeFile(packageFile,(await readFile(packageFile,'utf8'))+'\n// package configuration changed')
  expect((await generate(root)).components.find(c=>c.id==='status-filter')!.implementations.ios.status).toBe('stale')
  const original=(await generate(root)).sourceFingerprint
  await mkdir(join(root,'public/review-revisions'),{recursive:true})
  await writeFile(join(root,'public/review-revisions/test.json'),'{}')
  expect((await generate(root)).sourceFingerprint).toBe(original)
  await mkdir(join(root,'public/icons/dist'),{recursive:true})
  await writeFile(join(root,'public/icons/dist/icon.svg'),'<svg/>')
  expect((await generate(root)).sourceFingerprint).not.toBe(original)
  expect((await generate(root)).components.find(c=>c.id==='status-filter')!.implementations.web.status).toBe('stale')
  const source=join(root,'src/models.ts');await writeFile(source,(await readFile(source,'utf8'))+'\n// changed in test\n')
  expect((await generate(root)).components.find(c=>c.id==='status-filter')!.implementations.web.status).toBe('stale')
  await rename(source,source+'.missing')
  expect((await generate(root)).components.find(c=>c.id==='status-filter')!.implementations.web.status).toBe('missing')
 }finally{await rm(temp,{recursive:true,force:true})}
},60000)
