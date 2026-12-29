import type {Point} from './types'
export type Rect = Point & {width:number;height:number}
export const clampZoom = (z:number)=>Math.min(3,Math.max(.15,z))
export function zoomAt(scale:number, offset:Point, point:Point, factor:number) {
  const next=clampZoom(scale*factor)
  return {scale:next,offset:{x:point.x-(point.x-offset.x)*next/scale,y:point.y-(point.y-offset.y)*next/scale}}
}
export function fit(rect:Rect, width:number,height:number,padding=32) {
  const scale=clampZoom(Math.min((width-2*padding)/Math.max(rect.width,1),(height-2*padding)/Math.max(rect.height,1),1))
  return {scale,offset:{x:(width-rect.width*scale)/2-rect.x*scale,y:(height-rect.height*scale)/2-rect.y*scale}}
}
export function pack(items:{id:string;width:number;height:number}[],maxWidth=1000,gap=20) {
  const result:Record<string,Point>={};let x=0,y=0,row=0
  for(const item of items){if(x&&x+item.width>maxWidth){x=0;y+=row+gap;row=0}result[item.id]={x,y};x+=item.width+gap;row=Math.max(row,item.height)}
  return result
}
export function bounds(rects:Rect[]):Rect {
  if(!rects.length)return {x:0,y:0,width:1,height:1}
  const x=Math.min(...rects.map(r=>r.x)),y=Math.min(...rects.map(r=>r.y))
  return {x,y,width:Math.max(...rects.map(r=>r.x+r.width))-x,height:Math.max(...rects.map(r=>r.y+r.height))-y}
}
