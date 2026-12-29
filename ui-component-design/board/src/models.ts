export type FilterState = {selection:null|'pending'|'completed'|'all';open:boolean}
export type FilterAction = {type:'open'|'close'|'select';value?:'pending'|'completed'|'all'}
export function filterReduce(state:FilterState,action:FilterAction):FilterState {
  if(action.type==='open')return {...state,open:true}
  if(action.type==='close')return {...state,open:false}
  if(action.type==='select'&&state.open&&action.value&&['pending','completed','all'].includes(action.value))return {selection:action.value,open:false}
  return state
}
export function filterObserve(state:FilterState):FilterState & {triggerIcon:"filter"|"box"|"checked-box"|"list"}{return {...state,triggerIcon:state.selection===null?'filter':state.selection==='pending'?'box':state.selection==='completed'?'checked-box':'list'}}
export type ModalState={open:boolean;expanded:boolean}
export function modalReduce(state:ModalState,action:{type:string}):ModalState {
  if(action.type==='open')return {open:true,expanded:false}
  if(action.type==='close')return {open:false,expanded:false}
  if(action.type==='expand'&&state.open)return {...state,expanded:true}
  if(action.type==='collapse'&&state.open)return {...state,expanded:false}
  return state
}
export function buttonReduce(state:{disabled:boolean;count:number},action:{type:string}){return action.type==='activate'&&!state.disabled?{...state,count:state.count+1}:state}
