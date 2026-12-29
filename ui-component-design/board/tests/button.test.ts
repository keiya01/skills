import {test,expect} from 'vitest'
import fc from 'fast-check'
import cases from '../components/button/contract.json'
import {buttonReduce} from '../src/models'
test.each(cases.cases)('$id',c=>expect(c.actions.reduce(buttonReduce,c.initial)).toEqual(c.expected))
test('disabled activation does not count',()=>fc.assert(fc.property(fc.nat(),fc.boolean(),(count,disabled)=>{expect(buttonReduce({count,disabled},{type:'activate'}).count).toBe(count+(disabled?0:1))})))
