import type { CompositionDataset, DataTransformSpec, RuntimeScalar } from "../../types"

type Row=Record<string,RuntimeScalar|null>
const numeric=(value:RuntimeScalar|null|undefined)=>{const number=Number(value);if(!Number.isFinite(number))throw new Error("Chart transforms require finite numeric inputs");return number}

export function compileChartRows(dataset:CompositionDataset,transforms:DataTransformSpec[]):Row[]{
  let rows=dataset.rows.map(row=>({...row}))
  for(const transform of transforms){
    if(transform.kind==="filter") rows=rows.filter(row=>{const left=row[transform.input_field],right=transform.operand;switch(transform.operator){case"eq":return left===right;case"neq":return left!==right;case"gt":return numeric(left)>numeric(right);case"gte":return numeric(left)>=numeric(right);case"lt":return numeric(left)<numeric(right);case"lte":return numeric(left)<=numeric(right);default:throw new Error("Unsupported filter operator")}})
    else if(transform.kind==="derive") rows=rows.map(row=>{const left=numeric(row[transform.input_field]),right=numeric(transform.operand);let value:number;switch(transform.operator){case"add":value=left+right;break;case"subtract":value=left-right;break;case"multiply":value=left*right;break;case"divide":value=left/right;break;default:throw new Error("Unsupported derive operator")}if(!Number.isFinite(value))throw new Error("A derived chart value became non-finite");return{...row,[transform.output_field]:value}})
    else if(transform.kind==="normalize") {const values=rows.map(row=>numeric(row[transform.input_field]));const min=Math.min(...values),max=Math.max(...values),mean=values.reduce((a,b)=>a+b,0)/Math.max(values.length,1),sd=Math.sqrt(values.reduce((sum,value)=>sum+(value-mean)**2,0)/Math.max(values.length,1))||1;rows=rows.map((row,index)=>({...row,[transform.output_field]:transform.operator==="zscore"?(values[index]-mean)/sd:(values[index]-min)/(max-min||1)}))}
    else if(transform.kind==="bin") {const values=rows.map(row=>numeric(row[transform.input_field])),min=Math.min(...values),max=Math.max(...values),width=(max-min||1)/transform.bins;const counts=Array.from({length:transform.bins},(_,index)=>({[transform.output_field||"bin"]:min+(index+.5)*width,count:0}));values.forEach(value=>{const index=Math.min(transform.bins-1,Math.max(0,Math.floor((value-min)/width)));counts[index].count++});rows=counts}
    else if(transform.kind==="aggregate") {const groups=new Map<string,Row[]>();for(const row of rows){const key=JSON.stringify(transform.group_by.map(field=>row[field]));groups.set(key,[...(groups.get(key)||[]),row])}rows=Array.from(groups.values(),group=>{const result:Row={};transform.group_by.forEach(field=>result[field]=group[0][field]);const values=group.map(row=>numeric(row[transform.input_field]));result[transform.output_field]=transform.operator==="count"?group.length:transform.operator==="sum"?values.reduce((a,b)=>a+b,0):transform.operator==="min"?Math.min(...values):transform.operator==="max"?Math.max(...values):values.reduce((a,b)=>a+b,0)/values.length;return result})}
    if(rows.length>100_000)throw new Error("Compiled chart data exceeds the 100,000-row budget")
  }
  return rows
}
