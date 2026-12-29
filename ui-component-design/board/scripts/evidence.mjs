import {resolve,relative,sep} from 'node:path'
export const equalSet=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&new Set(a).size===a.length&&new Set(b).size===b.length&&a.length===b.length&&a.every(x=>b.includes(x))
const validNames=(xs)=>Array.isArray(xs)&&xs.length>0&&new Set(xs).size===xs.length&&xs.every(x=>typeof x==='string'&&x.length>0)
export function validateRunner(verification,id,platform){
 if(!verification)return null
 const v=verification
 if(v.runner==='vitest-browser'&&platform==='web'&&v.scope==='preview'&&v.browserCheck===id)return v
 if(v.runner==='swift-package'&&platform!=='web'&&v.scope==='model'&&typeof v.package==='string'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.testTarget)&&validNames(v.testIds)&&v.testIds.every(t=>t.startsWith(v.testTarget+'.')))return v
 throw Error('Unsupported verification configuration: '+id+'/'+platform)
}
export function evidenceMatches(impl,id,evidence){
 const v=impl.verification
 if(!v||!evidence||evidence.runner!==v.runner||evidence.scope!==v.scope)return false
 if(evidence.status!=='passed')return true
 if(v.runner==='vitest-browser')return equalSet(evidence.executedFiles,impl.testFiles)&&evidence.browserCheck===id
 if(v.runner==='swift-package')return equalSet(evidence.executedFiles,impl.testFiles)&&equalSet(evidence.executedIds,v.testIds)&&evidence.testTarget===v.testTarget
 return false
}
const result=(v,status,detail,extra={})=>({runner:v?.runner??null,scope:v?.scope??null,status,detail,...extra})
export function webEvidence({impl,id,project,report,browserReport,unit,browser,typecheck,build}){
 const v=impl.verification
 if(!v)return result(v,'not_run','No verification runner configured')
 if(!impl.testFiles.length)return result(v,'not_run','No runnable test files registered')
 if(!unit||unit.error||!report||!Array.isArray(report.testResults))return result(v,'error','Missing or invalid unit test report')
 if(unit.status!==0||report.success!==true)return result(v,'failed','Unit suite failed')
 const expected=impl.testFiles.map(p=>resolve(project,p))
 const matched=report.testResults.filter(t=>typeof t.name==='string'&&expected.includes(resolve(project,t.name)))
 const executedFiles=matched.map(t=>relative(project,resolve(project,t.name)))
 if(!equalSet(executedFiles,impl.testFiles))return result(v,'not_run','Some registered test files did not run',{executedFiles})
 if(matched.some(t=>t.status!=='passed'||!Array.isArray(t.assertionResults)||!t.assertionResults.length||t.assertionResults.some(a=>a.status!=='passed')))return result(v,'failed','A registered test was failed, skipped, pending, or had no assertions',{executedFiles})
 if(!build||build.error||build.status!==0||!typecheck||typecheck.error||typecheck.status!==0)return result(v,'failed','Build/typecheck failed',{executedFiles})
 if(!browser||browser.error||!browserReport)return result(v,'error','Missing browser report',{executedFiles})
 if(browser.status!==0||browserReport[id]==='failed')return result(v,'failed','Browser suite failed',{executedFiles})
 if(browserReport[id]!=='passed')return result(v,'not_run','Registered browser check did not run',{executedFiles})
 return result(v,'passed','All registered runnable tests and browser check passed',{executedFiles,browserCheck:id})
}
export function validateSwiftTarget({impl,project,description}){
 const v=impl.verification,packageRoot=resolve(project,v.package),targetMap=new Map((description?.targets??[]).map(t=>[t.name,t]))
 if(resolve(description?.path??'')!==packageRoot||!Array.isArray(description.dependencies)||description.dependencies.length)throw Error('Only configured local Swift packages without package dependencies are supported')
 const target=targetMap.get(v.testTarget)
 if(!target||target.type!=='test')throw Error('Configured Swift test target does not exist')
 const sources=t=>{
  if((t.product_dependencies??[]).length||(t.resources??[]).length)throw Error('Swift runner does not yet support product dependencies/resources')
  if(typeof t.path!=='string'||!Array.isArray(t.sources))throw Error('Swift package description is missing source paths')
  return t.sources.map(s=>relative(project,resolve(packageRoot,t.path,s)))
 }
 const testPaths=sources(target),testFiles=impl.testFiles,supportFiles=impl.testSupportFiles??[]
 if(!testFiles.length||testFiles.some(p=>!testPaths.includes(p))||testPaths.some(p=>!testFiles.includes(p)&&!supportFiles.includes(p)))throw Error('Declared Swift test target sources do not match registered tests/support')
 const visited=new Set(),required=[]
 const visit=name=>{if(visited.has(name))return;visited.add(name);const t=targetMap.get(name);if(!t||t.type==='test')throw Error('Unsupported Swift source target dependency');required.push(...sources(t));for(const dep of t.target_dependencies??[])visit(dep)}
 for(const dep of target.target_dependencies??[])visit(dep)
 if(!required.length||required.some(p=>!impl.sourceFiles.includes(p))||impl.sourceFiles.some(p=>p!==relative(project,resolve(packageRoot,'Package.swift'))&&!required.includes(p)))throw Error('Swift source dependencies do not match registered implementation sources')
 if(!impl.sourceFiles.includes(relative(project,resolve(packageRoot,'Package.swift')))&&!supportFiles.includes(relative(project,resolve(packageRoot,'Package.swift'))))throw Error('Register Package.swift in source or testSupport')
 return {testPaths,required}
}
const xmlDecode=s=>s.replace(/&(?:amp|lt|gt|quot|apos);/g,m=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[m]))
const attrs=s=>Object.fromEntries([...s.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)].map(m=>[m[1],xmlDecode(m[2])]))
export function swiftEvidence({impl,xml,run,enabled=true}){
 const v=impl.verification
 if(!v||!enabled)return result(v,'not_run','Swift runner not configured or not requested')
 if(!run||run.error||typeof xml!=='string')return result(v,'error','Missing Swift xUnit report')
 if(run.status!==0)return result(v,'failed','Swift test command failed')
 if(!/<testsuites(?:\s[^>]*)?>[\s\S]*<\/testsuites>\s*$/.test(xml))return result(v,'error','Invalid Swift xUnit report')
 const suites=[...xml.matchAll(/<testsuite\b([^>]*)>([\s\S]*?)<\/testsuite>/g)]
 if(!suites.length)return result(v,'not_run','No Swift test suites ran')
 const executedIds=[]
 for(const suite of suites){
  const a=attrs(suite[1]),cases=[...suite[2].matchAll(/<testcase\b([^>]*?)(?:\/\s*>|>([\s\S]*?)<\/testcase>)/g)]
  if(!/^\d+$/.test(a.tests??'')||Number(a.tests)!==cases.length||!['errors','failures','skipped'].every(k=>a[k]==='0'))return result(v,'failed','Swift suite had failed, skipped or unaccounted tests')
  for(const c of cases){const t=attrs(c[1]);if(!t.classname||!t.name||/<(?:failure|error|skipped)\b/.test(c[2]??''))return result(v,'failed','Swift test did not pass');executedIds.push(t.classname+'.'+t.name)}
 }
 if(!equalSet(executedIds,v.testIds))return result(v,'not_run','Executed Swift test IDs do not match declared test IDs',{executedIds})
 return result(v,'passed','Declared Swift model test target and exact test IDs passed',{executedIds,executedFiles:impl.testFiles,testTarget:v.testTarget})
}
