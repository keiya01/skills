import {test,expect} from 'vitest'
import fc from 'fast-check'
import {resolve} from 'node:path'
import {webEvidence,validateSwiftTarget,swiftEvidence,evidenceMatches,validateRunner} from '../scripts/evidence.mjs'
const project=resolve('/tmp/test-project')
const ok={status:0}
const web={verification:{runner:'vitest-browser',scope:'preview',browserCheck:'button'},testFiles:['tests/a.test.ts','tests/b.test.ts']}
const report=(files:string[],statuses=['passed'])=>({success:true,testResults:files.map(file=>({name:resolve(project,file),status:'passed',assertionResults:statuses.map(status=>({status}))}))})
const check=(r:unknown,impl=web)=>webEvidence({impl,id:'button',project,report:r,browserReport:{button:'passed'},unit:ok,typecheck:ok,build:ok,browser:ok})
test('every registered runnable Web file must run with only passing tests',()=>{
 const complete=check(report(web.testFiles));expect(complete.status).toBe('passed')
 expect(evidenceMatches(web,'button',complete)).toBe(true)
 expect(check(report([web.testFiles[0]])).status).toBe('not_run')
 expect(check(report(web.testFiles,['passed','pending'])).status).toBe('failed')
 expect(check(report(web.testFiles,[])).status).toBe('failed')
 expect(check(report([...web.testFiles,web.testFiles[0]])).status).toBe('not_run')
 expect(evidenceMatches(web,'button',{...complete,executedFiles:[web.testFiles[0]]})).toBe(false)
 expect(evidenceMatches(web,'button',{...complete,browserCheck:'other'})).toBe(false)
 expect(validateRunner(undefined,'button','web')).toBeNull()
 expect(()=>validateRunner({...web.verification,browserCheck:'other'},'button','web')).toThrow()
})
test('removing any registered test file prevents a pass',()=>{
 fc.assert(fc.property(fc.uniqueArray(fc.integer({min:1,max:100}),{minLength:1,maxLength:10}),fc.nat(),(ns,n)=>{
 const testFiles=ns.map(i=>'tests/'+i+'.test.ts'),missing=n%testFiles.length
 expect(check(report(testFiles.filter((_,i)=>i!==missing)),{...web,testFiles}).status).toBe('not_run')
 }),{numRuns:100})
})
const swift={verification:{runner:'swift-package',scope:'model',package:'native',testTarget:'ModelTests',testIds:['ModelTests.portableCases()']},sourceFiles:['native/Package.swift','native/Sources/Model/State.swift'],testFiles:['native/Tests/ModelTests/Cases.swift'],testSupportFiles:['native/Tests/ModelTests/Fixture.swift']}
const description={path:resolve(project,'native'),dependencies:[],targets:[
 {name:'ModelTests',type:'test',path:'Tests/ModelTests',sources:['Cases.swift','Fixture.swift'],target_dependencies:['Model']},
 {name:'Model',type:'library',path:'Sources/Model',sources:['State.swift']}
]}
const xml=(name='portableCases()',skipped=0,body='')=>`<?xml version="1.0"?><testsuites><testsuite name="TestResults" errors="0" tests="1" failures="0" skipped="${skipped}"><testcase classname="ModelTests" name="${name}">${body}</testcase></testsuite></testsuites>`
test('Swift target source and test paths must match the declared manifest',()=>{
 expect(validateSwiftTarget({impl:swift,project,description}).required).toEqual(['native/Sources/Model/State.swift'])
 expect(()=>validateSwiftTarget({impl:{...swift,testFiles:['native/Tests/Unrelated.swift']},project,description})).toThrow(/test target/)
 expect(()=>validateSwiftTarget({impl:{...swift,sourceFiles:['native/Package.swift','native/Sources/Other.swift']},project,description})).toThrow(/source dependencies/)
 expect(()=>validateSwiftTarget({impl:{...swift,testSupportFiles:[]},project,description})).toThrow(/test target/)
 expect(()=>validateSwiftTarget({impl:{...swift,sourceFiles:['native/Sources/Model/State.swift']},project,description})).toThrow(/Package.swift/)
 expect(()=>validateSwiftTarget({impl:swift,project,description:{...description,dependencies:[{}]}})).toThrow(/package dependencies/)
 expect(()=>validateRunner({...swift.verification,scope:'device'},'filter','ios')).toThrow()
})
test('exact Swift test IDs, nonzero result and skipped tests are checked',()=>{
 const pass=swiftEvidence({impl:swift,xml:xml(),run:ok});expect(pass.status).toBe('passed')
 expect(evidenceMatches(swift,'filter',pass)).toBe(true)
 expect(evidenceMatches(swift,'filter',{...pass,executedIds:['ModelTests.other()']})).toBe(false)
 expect(swiftEvidence({impl:swift,xml:xml('other()'),run:ok}).status).toBe('not_run')
 expect(swiftEvidence({impl:swift,xml:xml('portableCases()',1,'<skipped/>'),run:ok}).status).toBe('failed')
 expect(swiftEvidence({impl:swift,xml:xml(),run:{status:1}}).status).toBe('failed')
 expect(swiftEvidence({impl:swift,xml:undefined,run:ok}).status).toBe('error')
})
