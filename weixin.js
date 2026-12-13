// Desktop only. Login credentials and the reply destination never enter this page.
const wxBridge=window.desktopWindow;
const wxLabels={idle:"未绑定",loading:"正在连接",scan:"等待扫码",confirm:"请在手机上确认",pin:"需要验证",paused:"已绑定 · 已暂停",online:"已连接",reconnecting:"重新连接中",error:"连接异常"};
let wxRun=null;

customElements.define("deskflow-weixin",class extends HTMLElement{
  connectedCallback(){
    this.unsubscribe=wxBridge.onWeixin("state",data=>this.draw(data));
    this.onclick=e=>{
      const action=e.target.closest("[data-wx]")?.dataset.wx;
      if(!action)return;
      if(action==="remove"&&!confirm("停止接收并移除本机绑定？历史对话会保留，微信侧授权可在手机上管理。"))return;
      this.send({type:action,tools:!!this.querySelector("[name=remoteTools]")?.checked});
    };
    this.onchange=e=>{
      if(e.target.name==="wxAgent"){prefs.wxAgent=e.target.value;save()}
    };
    this.onsubmit=e=>{
      e.preventDefault();
      const pin=e.target.elements.pin.value.trim();
      e.target.reset();
      this.send({type:"pin",pin});
    };
    this.send({type:"state"});
  }
  disconnectedCallback(){this.unsubscribe?.()}
  async send(action){
    try{
      const result=await wxBridge.weixin(action);
      if(this.isConnected)this.draw(result);
    }catch{notify("无法访问微信连接器，请重启客户端。")}
  }
  draw({phase,online,bound,note,qrImage,tools,busy}){
    const button=(action,label,primary=false)=>`<button type="button" data-wx="${action}" class="${primary?"primary":""}">${label}</button>`;
    const waiting=["loading","scan","confirm","pin"].includes(phase);
    const agents=builtInAgents.map(row=>`<option value="${row.id}" ${prefs.wxAgent===row.id?"selected":""}>${row.name}</option>`).join("");
    this.innerHTML=`<section class="folder-panel wx-card">
      <header>${icon("chat")}<strong>微信 ClawBot</strong><small data-live="${online}">${wxLabels[phase]||"未连接"}</small></header>
      <p>用本人微信扫码，直接连接 iLink。仅接收开启后绑定人发来的文字私信，使用默认对话模型。退出客户端后暂停。</p>
      ${qrImage?`<figure><img src="${safe(qrImage)}" alt="用本人微信扫描绑定二维码"><figcaption>请勿分享二维码。扫码后在手机上确认。</figcaption></figure>`:""}
      ${phase==="pin"?'<form><input name="pin" aria-label="绑定验证码" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{4,10}" required placeholder="输入微信显示的绑定验证码"><button class="primary">提交验证</button></form>':""}
      <div><label>微信助手<select name="wxAgent" ${online||waiting?"disabled":""}><option value="">普通对话</option>${agents}</select></label>
      <label><input name="remoteTools" type="checkbox" ${tools?"checked":""} ${online||waiting?"disabled":""}>允许远程工具</label></div>
      <p>勾选后可使用已授权的本机工具、网页搜索和 MCP。每次调用仍需电脑确认。微信消息保存在「微信空间」，不附加长期记忆。</p>
      ${note?`<p role="status">${safe(note)}</p>`:""}
      <footer>${waiting?button("pause","取消"):online?button("pause",busy?"停止任务并暂停":"暂停接收"):bound?button("remove","移除绑定")+button("start","开启接收",true):button("login","扫码绑定",true)}</footer>
    </section>`;
  }
});

async function weixinAnswer(task){
  if(chatPending)return "电脑正在处理其他任务，请稍后重新发送。";
  const model=visibleChatModels().find(m=>m[0]===modelPreferences().defaultId);
  if(!model)return "请先在电脑端配置默认对话模型。";
  const agent=builtInAgents.find(a=>a.id===prefs.wxAgent);
  let project=spaces.indexOf("微信空间");
  if(project<0){project=spaces.length;spaces.push("微信空间")}
  const conversation=state.conversations.find(c=>c.wxThread===task.thread&&c.status==="active");
  const messages=chatMessages(conversation,task.text,"",state.jobs.filter(j=>j.wxThread===task.thread));
  const assistant={text:(agent?.text||"你是 Deskflow 微信助手。")+" 当前通过微信私信交流，简洁回答。仅使用本会话中的信息，不泄露凭据。"+(task.tools?"":"当前没有工具权限，不能声称已操作电脑。")};
  applyAgent(messages,assistant);
  const job={id:"wx-"+conversationId(),project,wxThread:task.thread,assistantId:agent?.id,title:task.text.slice(0,36),mode:"chat",type:"微信私信",prompt:task.text,sentText:task.text,answer:"",modelName:model[1],model:model[0],status:"回复中",steps:["收到微信私信"],calls:0};
  recordConversation(job,task.text,conversation,false);
  const thread=state.conversations.find(c=>c.id===job.conversation);
  thread.wxThread=task.thread;
  const controller=new AbortController();
  wxRun={id:task.id,controller};
  beginRun(job,controller);
  chatPending=true;
  controller.signal.addEventListener("abort",()=>wxBridge.connectors({type:"stop",runId:job.id}).catch(()=>{}),{once:true});
  state.jobs.unshift(job);
  try{
    save();
    $("#spacePicker").innerHTML=spacePickerMarkup();
    updateConversationSidebar();
    if(page==="home"&&activeConversation===thread.id)render({toLatest:true});
    syncRunButton();
    const effort=selectedEffort(model[0]);
    let paint=0;
    const append=delta=>{
      job.answer+=delta;
      if(Date.now()-paint>150){paint=Date.now();refreshGenerationAnswer(job)}
    };
    job.answer=task.tools?
      await runSteps(job,messages,effort,append,controller,{computer:true,...agentToolOptions(agent)}):
      await requestNvidiaReply(job.model,messages,effort,append,controller.signal,outputTokens(agent?"agentTokens":"chatTokens"));
    controller.signal.throwIfAborted();
    job.status="已回复";
    return job.answer;
  }catch(e){
    job.status=controller.signal.aborted?"已停止":"回复中断";
    job.error=controller.signal.aborted?"已停止微信任务。":e.message;
    return controller.signal.aborted?"任务已停止。":"任务未完成，请在电脑上查看具体原因。";
  }finally{
    chatPending=false;wxRun=null;endRun(job);
    save();refreshGenerationAnswer(job);updateConversationSidebar();
  }
}
wxBridge.onWeixin("task",async task=>{
  if(task.stop){
    if(wxRun?.id===task.stop)wxRun.controller.abort();
    return;
  }
  let text="";
  try{text=await weixinAnswer(task)}
  catch{notify("微信私信未处理，请检查客户端配置。")}
  await wxBridge.weixin({type:"answer",id:task.id,text}).catch(()=>notify("微信回复提交失败"));
});
