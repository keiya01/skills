export type Props = Record<string, string | boolean | number>
export type Prop = { type:'string'|'boolean'|'number'|'enum'; default:string|boolean|number; options?:string[]; min?:number; max?:number; step?:number }
export type Variant = {name:string; props:Props}
export type Reference = {kind:'file'|'directory'; path:string; entry?:string; symbol?:string}
export type Implementation = {source:Reference[];tests:Reference[];hash:string|null;status?:string;verification?:{runner:string;scope:string}|null;testSupport?:Reference[];evidence?:{runner:string|null;scope:string|null;detail:string;executedFiles?:string[];executedIds?:string[];browserCheck?:string;testTarget?:string}}
export type ContractCase = {id:string;description?:string;initial:Record<string,unknown>;actions:Record<string,unknown>[];expected:Record<string,unknown>}
export type Component = {id:string;name:string;group:string;feature?:string;description:string;preview:string;exportName:string;props:Record<string,Prop>;variants:Variant[];contract?:string;contractData?:{schemaVersion:1;componentId:string;cases:ContractCase[]}|null;implementations:Record<string,Implementation>;status?:string}
export type Point = {x:number;y:number}
export type Layout = {schemaVersion:1;groups:Record<string,Point>;components:Record<string,Point>}
export type Preview = (props:Props, emit:(event:string,value?:unknown)=>void)=>HTMLElement
