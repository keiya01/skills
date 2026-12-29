import {test,expect} from 'vitest'
import fc from 'fast-check'
import data from '../components/half-sheet/contract.json'
import {modalReduce} from '../src/models'
test.each(data.cases)('$id',c=>expect(c.actions.reduce(modalReduce,c.initial)).toEqual(c.expected))
test('closed sheets cannot be expanded',()=>fc.assert(fc.property(fc.array(fc.constantFrom('open','close','expand','collapse')),actions=>{
 let state={open:false,expanded:false};for(const type of actions){state=modalReduce(state,{type});if(!state.open)expect(state.expanded).toBe(false)}
})))
