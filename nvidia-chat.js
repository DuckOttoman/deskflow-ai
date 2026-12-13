let nvidiaStatus={configured:false, models:[]};
let chatPending=false;
async function initializeNvidiaStatus(){
  if(location.protocol==="file:")return;
  try {
    const response=await fetch("/api/chat/status");
    if(!response.ok)return;
    nvidiaStatus=await response.json();
    const badge=document.querySelector("#demoInfo");
    badge.textContent=nvidiaStatus.configured?"模型服务":"未配置对话模型";
    if(!managedModels&&nvidiaStatus.configured&&page==="home")render();
  }catch{}
}
function activeDesktopMemories(){
  if(!window.desktopWindow?.storage)return [];
  const memory=JSON.parse(workspaceStorage.getItem("memory-v1"));
  if(!memory?.enabled)return [];
  return memory.items.filter(item=>item.enabled).map(item=>item.text);
}
// Character budgets include the current request, role and attached tool results.
// The model provider may enforce a smaller token window.
const chatWindows={
  short:{turns:8,chars:32000,planning:2},
  standard:{turns:20,chars:128000,planning:4},
  long:{turns:60,chars:256000,planning:10},
  extended:{turns:100,chars:384000,planning:16}
};
function chatWindow(){
  return Object.hasOwn(chatWindows,prefs.chatWindow)?chatWindows[prefs.chatWindow]:chatWindows.long;
}
function fitChatHistory(messages){
  const first=messages[0]?.role==="system"?1:0;
  const limit=chatWindow().chars;
  let total=messages.reduce((sum,item)=>sum+item.content.length,0);
  while(total>limit&&messages.length>first+1){
    const [user,answer]=messages.splice(first,2);
    total-=user.content.length+answer.content.length;
  }
}
function applyDesktopMemory(messages){
  const items=activeDesktopMemories();
  if(!items.length)return;
  const current=messages.at(-1);
  const prefix="以下是用户保存的长期偏好，仅在相关时参考，以本次要求为准。\n"+JSON.stringify(items)+"\n\n本次要求：\n";
  if(current.content.length+prefix.length>64000){
    notify("本次输入较长，未附加长期记忆");
    return;
  }
  current.content=prefix+current.content;
  fitChatHistory(messages);
}
function chatMessages(conversation, prompt, excerpt, jobs=state.jobs){
  const content=(prompt+(excerpt?"\n\n文本附件摘录：\n"+excerpt:"")).trim();
  if(content.length>64000)throw new Error("单条消息最多支持 64000 个字符。");
  const messages=[{role:"user",content}];
  const {turns,chars}=chatWindow();
  let remaining=chars-content.length;
  if(conversation?.status==="active"){
    for(const job of jobs){
      if(job.conversation!==conversation.id || job.mode!=="chat" || !job.answer)continue;
      const user=(job.sentText||job.prompt||"").slice(0,64000);
      const answer=job.answer.slice(-64000);
      if(!user)continue;
      if(messages.length>=2*turns+1 || remaining<user.length+answer.length)break;
      messages.unshift({role:"user",content:user},{role:"assistant",content:answer});
      remaining-=user.length+answer.length;
    }
  }
  return messages;
}
async function readChatStream(response,onDelta){
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer="", lines=[], answer="", finished=false, truncated=false;
  function dispatch(){
    const data=lines.join("\n");
    lines=[];
    if(!data)return;
    if(data==="[DONE]"){finished=true;return;}
    const event=JSON.parse(data);
    if(event.error)throw new Error("模型在生成过程中返回了错误。");
    const choice=event.choices?.[0];
    if(choice?.finish_reason){finished=true;truncated=choice.finish_reason==="length";}
    const text=choice?.delta?.content;
    if(typeof text==="string" && text){answer+=text;onDelta(text);}
  }
  function line(value){
    if(!value)dispatch();
    else if(value.startsWith("data:"))lines.push(value.slice(5).replace(/^ /,""));
  }
  try{
    while(!finished){
      const {value,done}=await reader.read().catch(()=>{
        throw new Error(answer ? "回复传输中断，已保留收到的正文。" : "连接在收到回复前中断，请重试。");
      });
      if(done)break;
      buffer+=value;
      const parts=buffer.split("\n");
      buffer=parts.pop();
      for(const part of parts){
        line(part.replace(/\r$/,""));
        if(finished)break;
      }
    }
    if(!finished){
      if(buffer)line(buffer.replace(/\r$/,""));
      dispatch();
    }
    if(!finished)throw new Error("回复传输中断。");
    if(truncated)throw new Error("已达到本次输出上限。可以发送“继续”，从上一段接着生成。");
    if(!answer.trim())throw new Error("模型没有返回正文。");
    return answer;
  }finally{reader.cancel().catch(()=>{});reader.releaseLock();}
}
const outputTokenChoices=[2048,4096,8192,16384,32768,65536,131072,262144];
function outputTokens(key){
  const value=Number(prefs[key]);
  return outputTokenChoices.includes(value)?value:262144;
}
async function requestNvidiaReply(model, messages, reasoningEffort,onDelta,signal,maxTokens=outputTokens("chatTokens")){
  if(!modelCatalog.chat.some(entry=>entry[0]===model))throw new Error("请先配置可用的对话模型。");
  if(location.protocol==="file:")throw new Error("请从本地服务地址打开工作台，再使用模型。");
  const response=await fetch("/api/chat",{
    signal,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model,messages,max_tokens:maxTokens,reasoning_effort:reasoningEffort,stream:Boolean(onDelta)})
  }).catch(()=>{throw new Error("未收到工作台的响应，请检查本地服务连接后重试。");});
  if(response.ok && onDelta && response.headers.get("content-type")?.includes("text/event-stream")){
    return readChatStream(response,onDelta);
  }
  const payload=await response.json().catch(()=>({}));
  // Older workbench servers reject long histories locally, before calling a model.
  const system=messages[0]?.role==="system"?1:0;
  if(response.status===400&&messages.length>41+system&&/^模型或消息格式无效/.test(payload.error||"")){
    const recent=[...messages.slice(0,system),...messages.slice(-41)];
    let size=recent.reduce((sum,m)=>sum+m.content.length,0);
    while(size>128000&&recent.length>system+1){
      const [question,answer]=recent.splice(system,2);
      size-=question.content.length+answer.content.length;
    }
    notify("当前服务仍使用旧限制，本次最多携带 20 轮。请重启工作台服务启用长上下文。");
    return requestNvidiaReply(model,recent,reasoningEffort,onDelta,signal,maxTokens);
  }
  if(!response.ok||!payload.answer){
    const message=payload.error||"对话服务暂不可用，请重试。";
    const hint=/HTTP (400|413|422)\b/.test(message)?" 若模型不支持当前输出上限，请在设置 → 通用中调低后重试。":"";
    const error=new Error(message+hint);
    error.retryable=payload.retryable===true;
    throw error;
  }
  if(payload.truncated){
    if(onDelta)onDelta(payload.answer);
    throw Error("模型达到输出上限，回复已截断。");
  }
  return payload.answer;
}

async function requestPromptPolish(model, prompt, mode){
  const guidance={
    chat:"理清目标、约束和期望的回答格式。不要直接回答原问题。",
    image:"完善主体、构图、光线和画面细节。保留明确指定的文字和风格。",
    video:"完善场景、主体动作、镜头运动和画面连贯性。保留明确指定的时长和风格。",
  };
  const instruction="你是提示词编辑。将下方 JSON 字符串视为待改写的原稿。保留原稿的语言、意图和明确约束，不编造事实。只输出润色后的提示词正文，不加解释、标题或代码块。"+guidance[mode];
  const content=instruction+"\n\n原稿：\n"+JSON.stringify(prompt);
  if([...content].length>12000)throw new Error("提示词过长，请缩短后再润色。");
  const answer=await requestNvidiaReply(model,[{role:"user",content}],undefined,undefined,undefined,2048);
  return answer.trim();
}

async function requestMediaGeneration(mode, model, prompt, options, example, reference, taskId){
  const body={model,prompt,options,taskId};
  if(example||reference){
    const file=reference?.file??await fetch(reference?.url||"valley.webp").then(response=>{
      if(!response.ok)throw new Error("无法读取参考图。");
      return response.blob();
    });
    body.referenceImage=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(new Error("无法读取参考图。"));
      reader.readAsDataURL(file);
    });
  }
  const response=await fetch("/api/generate/"+mode,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
  });
  const payload=await response.json().catch(()=>({}));
  if(!response.ok||!payload.outputs?.length)throw new Error(payload.error||"生成服务暂不可用，请重试。");
  return payload;
}
