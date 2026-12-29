import {button,el,propsControl,card,inspector} from './controls'
import {filterReduce,filterObserve,modalReduce,buttonReduce,type FilterState} from './models'
import type {Preview,Component} from './types'
export const buttonPreview:Preview=(props,emit)=>{
 const root=el('div','demo');let state={disabled:!!props.disabled,count:0}
 const b=button(String(props.label),()=>{state=buttonReduce(state,{type:'activate'});emit('activate',state.count);count.textContent='Activations: '+state.count},'demo-button');b.disabled=state.disabled;b.dataset.tone=String(props.tone);const count=el('small','','Activations: 0');root.append(b,count);return root
}
export const filterPreview:Preview=(props,emit)=>{
 const root=el('div','filter-demo');let state:FilterState={selection:props.selection==='none'?null:props.selection as FilterState['selection'],open:!!props.open}
 const labels={pending:'Pending',completed:'Completed',all:'All'}
 function update(){const observation=filterObserve(state);root.replaceChildren();const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('width','22');icon.setAttribute('height','22');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');icon.setAttribute('stroke-width','1.7');icon.setAttribute('stroke-linecap','round');icon.setAttribute('stroke-linejoin','round');icon.setAttribute('aria-hidden','true');const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',({filter:'M4 6h16M7 12h10M10 18h4',box:'M5 5h14v14H5z','checked-box':'M5 5h14v14H5zM8 12l3 3 5-6',list:'M5 6h14M5 12h14M5 18h14'})[observation.triggerIcon]);icon.append(path)
 const trigger=button('',()=>{state=filterReduce(state,{type:state.open?'close':'open'});emit('change',filterObserve(state));update();root.querySelector('button')?.focus()},'filter-trigger');trigger.append(icon);trigger.setAttribute('aria-label','Filter: '+(state.selection?labels[state.selection]:'Not set'));trigger.setAttribute('aria-expanded',String(state.open));root.append(trigger)
 if(state.open){const menu=el('div','filter-options');menu.setAttribute('role','group');menu.setAttribute('aria-label','Filter options');for(const [key,label] of Object.entries(labels)){const b=button(label+(state.selection===key?' ✓':''),()=>{state=filterReduce(state,{type:'select',value:key as NonNullable<FilterState['selection']>});emit('select',filterObserve(state));update();root.querySelector('button')?.focus()},'filter-option');b.setAttribute('aria-pressed',String(state.selection===key));menu.append(b)}root.append(menu)}
 root.onkeydown=e=>{if(e.key==='Escape'&&state.open){state=filterReduce(state,{type:'close'});update();root.querySelector('button')?.focus();e.stopPropagation()}}
 }update();return root
}
export const modalPreview:Preview=(props,emit)=>{
 const root=el('div','modal-demo');let state={open:!!props.open,expanded:!!props.open&&!!props.expanded}
 const render=()=>{root.replaceChildren(button('Open sheet',()=>act('open'),'demo-button'));if(state.open){const sheet=el('section','demo-sheet');sheet.setAttribute('aria-label','Preview sheet');sheet.append(button('⎯',()=>act(state.expanded?'collapse':'expand'),'grabber'),el('strong','','Task details'),el('p','','Plan · Design'));if(state.expanded)sheet.append(el('p','','Review · Deliver'));sheet.append(button('Close',()=>act('close')));root.append(sheet)}}
 const act=(type:string)=>{state=modalReduce(state,{type});emit(type,state);render()};render();return root
}
export const propPreview:Preview=(props,emit)=>{const root=el('div','demo');root.append(propsControl(String(props.label),{type:'boolean',default:false},!!props.checked,v=>emit('change',v)));return root}
const sample:Component={id:'sample',name:'Sample button',group:'Self design',description:'A button activates only when enabled. The count is local to this preview.',preview:'',exportName:'',props:{label:{type:'string',default:'Confirm'},disabled:{type:'boolean',default:false},tone:{type:'enum',default:'accent',options:['accent','neutral']}},variants:[{name:'Default',props:{}}],implementations:{}}
export const cardPreview:Preview=(props,emit)=>card({...sample,name:String(props.title)},buttonPreview,v=>{emit('inspect',v);inspector(sample,v,buttonPreview)})
export const groupPreview:Preview=(props,emit)=>{const root=el('div','mini-group');root.append(el('strong','',String(props.title)),el('div','mini-cards','Card A   ·   Card B'),button('Move group',()=>emit('move')));return root}
export const inspectorPreview:Preview=(props,emit)=>{const root=el('div','demo');root.append(button(String(props.label),()=>{emit('open');inspector(sample,sample.variants[0],buttonPreview)}));return root}

import tokens from '../tokens.json'
export const tokensPreview:Preview=(props)=>{
 const root=el('div','tokens-preview')
 for(const [name,t] of Object.entries(tokens.color)){const item=el('div','swatch');const color=el('span','swatch-color');color.style.background='rgb('+t.$value.components.map(c=>Math.round(c*255)).join(' ')+')';color.setAttribute('aria-label',name);item.append(color);if(props.showLabels)item.append(el('small','',name));root.append(item)}
 root.append(el('small','','Spacing: '+tokens.spacing.unit.$value.value+' '+tokens.spacing.unit.$value.unit),el('small','','Motion: '+tokens.motion.quick.$value.value+' '+tokens.motion.quick.$value.unit));return root
}

import {focusCard} from './review-ui'
export const reviewPanelPreview:Preview=(props)=>{
 const variants=[sample.variants[0],{name:'Disabled',props:{disabled:true}}]
 // Dogfood the production focus card with a small fixture; do not recursively render the board.
 return focusCard({...sample,variants},buttonPreview,String(props.variant),true)
}
