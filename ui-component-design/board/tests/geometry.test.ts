import {test,expect} from 'vitest'
import fc from 'fast-check'
import {zoomAt,pack,fit,bounds} from '../src/geometry'
test('zoom keeps pointer world-coordinate anchored',()=>fc.assert(fc.property(fc.integer({min:1,max:20}),fc.integer(),fc.integer(),(factor,x,y)=>{
 const a={x,y},offset={x:20,y:-100};const r=zoomAt(1,offset,a,factor/10)
 expect((a.x-r.offset.x)/r.scale).toBeCloseTo(a.x-offset.x,3);expect((a.y-r.offset.y)/r.scale).toBeCloseTo(a.y-offset.y,3)
})))
test('automatic packing is deterministic and non-overlapping',()=>fc.assert(fc.property(fc.array(fc.record({width:fc.integer({min:1,max:300}),height:fc.integer({min:1,max:300})}),{maxLength:30}),items=>{
 const input=items.map((i,id)=>({...i,id:String(id)})),p=pack(input,600,10);expect(pack(input,600,10)).toEqual(p)
 for(const a of input)for(const b of input)if(a.id<b.id){const A=p[a.id],B=p[b.id];expect(A.x+a.width<=B.x||B.x+b.width<=A.x||A.y+a.height<=B.y||B.y+b.height<=A.y).toBe(true)}
})))
test('fit centers bounds',()=>{const r=bounds([{x:-10,y:10,width:300,height:200},{x:200,y:100,width:500,height:100}]);const f=fit(r,900,600);expect(r.x*f.scale+f.offset.x+r.width*f.scale/2).toBeCloseTo(450);expect(r.y*f.scale+f.offset.y+r.height*f.scale/2).toBeCloseTo(300)})
