import { workerData, parentPort } from 'node:worker_threads'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'

// Only the submitted source string crosses into QuickJS. No host callbacks or module loader.
async function preview(){
  const engine=await newQuickJSWASMModuleFromVariant(variant)
  const deadline=Date.now()+1000
  const code='let __output="";const console={assert:(ok,msg)=>{if(!ok)throw new Error(msg||"断言失败")},log:(...xs)=>{__output=(__output+xs.map(String).join(" ")+"\\n").slice(0,4000)}};\n'+workerData+'\n;String(__output).slice(0,4000)'
  return engine.evalCode(code,{memoryLimitBytes:16*1024*1024,maxStackSizeBytes:256*1024,shouldInterrupt:()=>Date.now()>=deadline})
}
preview().then(result=>parentPort?.postMessage(String(result||'执行结束，没有 console.log 输出。')))
  .catch(error=>parentPort?.postMessage('运行失败或超出沙盒限制：'+String(error?.message||error).slice(0,400)))
