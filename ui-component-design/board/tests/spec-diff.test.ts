import {test,expect} from 'vitest'
import {specDiff} from '../src/spec-diff'
import type {Component} from '../src/types'
const base:Component={id:'x',name:'Example',group:'G',description:'Description',preview:'',exportName:'',props:{label:{type:'string',default:'A'}},variants:[{name:'A',props:{}},{name:'B',props:{label:'B'}}],implementations:{}}
test('compares registered properties and scoped variants, not verification state',()=>{
 const next=structuredClone(base);next.props.label.default='C';next.variants[1].props.label='D'
 expect(specDiff(base,next,'A').map(x=>x.label)).toEqual(['Prop · label'])
 expect(specDiff(base,next).map(x=>x.label)).toEqual(['Prop · label','Variant · B'])
 expect(specDiff(base,structuredClone(base))).toEqual([])
})
test('new component and removal are explicit',()=>{expect(specDiff(undefined,base).some(x=>x.label==='Component')).toBe(true);expect(specDiff(base,undefined).some(x=>x.label==='Component')).toBe(true)})
