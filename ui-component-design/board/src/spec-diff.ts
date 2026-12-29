import type {Component} from './types'
export const canonical=(value:unknown)=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
export type Change={label:string;before:unknown;after:unknown}
export function specDiff(before:Component|undefined,after:Component|undefined,variant?:string):Change[]{
 const changes:Change[]=[]
 function compare(label:string,b:unknown,a:unknown){if(canonical(b)!==canonical(a))changes.push({label,before:b,after:a})}
 function mapDiff(label:string,b:Record<string,unknown>,a:Record<string,unknown>){for(const k of [...new Set([...Object.keys(b),...Object.keys(a)])].sort())compare(label+' · '+k,b[k],a[k])}
 if(!before||!after)compare('Component',before?.name,after?.name)
 compare('Description',before?.description,after?.description)
 mapDiff('Prop',before?.props??{},after?.props??{})
 const variants=(c:Component|undefined)=>Object.fromEntries((c?.variants??[]).filter(v=>!variant||v.name===variant).map(v=>[v.name,v.props]))
 mapDiff('Variant',variants(before),variants(after))
 const cases=(c:Component|undefined)=>Object.fromEntries((c?.contractData?.cases??[]).map(v=>[v.id,v]))
 mapDiff('Behavior contract',cases(before),cases(after))
 return changes
}
