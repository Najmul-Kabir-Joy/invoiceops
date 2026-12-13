import assert from 'node:assert/strict'
export function price(model,u,ri,ro){
 const google=model.startsWith('gemini-')
 const input=google?u.promptTokenCount:u.input_tokens
 const reasoning=(google?u.thoughtsTokenCount:u.output_tokens_details?.reasoning_tokens)??0
 const output=google?u.candidatesTokenCount+reasoning:u.output_tokens
 const cached=(google?u.cachedContentTokenCount:u.input_tokens_details?.cached_tokens)??0
 const write=u.input_tokens_details?.cache_write_tokens??0
 const long=u.input_tokens_details?.cache_write_tokens_details?.ttl_12h_tokens??0
 for(const v of [input,output,reasoning,cached,write,long])assert(Number.isSafeInteger(v)&&v>=0)
 assert(input>=write+cached&&write>=long&&input<272000)
 const fraction=google||model==='gpt-6-luna'?.10:.05
 const usd=((input-cached-write)*ri+cached*ri*fraction+(write-long)*ri*1.25+long*ri*2.5+output*ro)/1e6
 const upper=Math.max(usd,(input*ri*1.25+output*ro)/1e6)
 return {input,output,reasoning,cached,write,long,usd,upper}
}
export function reserve(plan,ledger,j,max){
 const [ri,ro]=plan.standardUsdPerMillionInOut[j.provider]
 const hold=(32768*j.pages*ri*2.5+max*ro)/1e6
 if(ledger.length>=plan.approvedCalls||ledger.some(x=>!Number.isFinite(x.upper)||x.seq===j.seq)||ledger.reduce((v,x)=>v+x.upper,hold)>plan.approvedUSD)throw Error('limit')
 return hold
}
