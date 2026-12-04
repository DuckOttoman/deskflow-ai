let nvidiaStatus={configured:false, models:[]};
let chatPending=false;
async function initializeNvidiaStatus(){
  if(location.protocol==="file:")return;
  try {
    const response=await fetch("/api/chat/status");
    if(!response.ok)return;
    nvidiaStatus=await response.json();
    const badge=document.querySelector("#demoInfo");
    badge.textContent=nvidiaStatus.configured?"NVIDIA 对话":"未配置模型";
  }catch{}
}
function chatMessages(conversation, prompt, excerpt){
  const history=conversation?.status==="active"?state.jobs.filter(job=>job.conversation===conversation.id&&job.live).slice(0,10).reverse():[];
  const messages=history.flatMap(job=>[
    {role:"user",content:(job.sentText||job.prompt).slice(0,12000)},
    {role:"assistant",content:job.answer.slice(0,12000)}
  ]);
  messages.push({role:"user",content:(prompt+(excerpt?"\n\n文本附件摘录：\n"+excerpt:"")).trim().slice(0,12000)});
  return messages;
}
async function requestNvidiaReply(model, messages){
  if(!modelCatalog.chat.some(entry=>entry[0]===model))throw new Error("请选择列表中的 NVIDIA 对话模型。");
  if(location.protocol==="file:")throw new Error("请从本地服务地址打开工作台，再使用真实对话。");
  const response=await fetch("/api/chat",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model,messages})
  });
  const payload=await response.json().catch(()=>({}));
  if(!response.ok||!payload.answer)throw new Error(payload.error||"对话服务暂不可用，请重试。");
  return payload.answer;
}
