import {test,expect} from 'vitest'
import fc from 'fast-check'
import data from '../components/status-filter/contract.json'
import {filterReduce,filterObserve,type FilterState,type FilterAction} from '../src/models'
test.each(data.cases)('$id',c=>expect(filterObserve((c.actions as FilterAction[]).reduce(filterReduce,c.initial as FilterState))).toEqual(c.expected))
test('selection always closes; opening and closing preserve selection',()=>fc.assert(fc.property(fc.array(fc.constantFrom<FilterAction>({type:'open'},{type:'close'},{type:'select',value:'pending'},{type:'select',value:'completed'},{type:'select',value:'all'})),actions=>{
 let state:FilterState={open:false,selection:null}
 for(const a of actions){const next=filterReduce(state,a);if(a.type!=='select'||!state.open)expect(next.selection).toEqual(state.selection);else {expect(next.open).toBe(false);expect(next.selection).toBe(a.value)}state=next}
})))
