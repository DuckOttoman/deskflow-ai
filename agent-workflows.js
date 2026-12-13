// A service must be permitted by the connector and selected for this assistant.
function agentToolOptions(agent){
  const agentId=agent?.id||"";
  const choices=prefs.agentTools?.[agentId];
  const allowed=prefs.agentServices||[];
  const ids=allowed.filter(id=>choices?.ids?.includes(id));
  const search=choices?.search??(agentId==="builtin-web"&&prefs.webSearch!==false);
  return {agentId,ids,search};
}
function executionOptions(agent){
  if(!agent||!window.desktopWindow?.connectors)return null;
  const tools=agentToolOptions(agent);
  if(codeSession)return {...tools,code:codeSession};
  if(multiStep||tools.ids.length||tools.search)return {...tools,computer:multiStep};
  return null;
}
function currentAssistant(){
  return typeof codeSession!=="undefined"&&codeSession?builtInAgents.find(a=>a.id==="builtin-dev"):selectedAgent();
}
function toolButton(agent){
  if(!agent||!window.desktopWindow?.connectors)return "";
  const {ids,search}=agentToolOptions(agent);
  return '<button type="button" id="agentTools" aria-controls="dockMenu" aria-expanded="false" title="选择当前智能体可调用的服务">'+icon("plug")+'MCP · '+(ids.length+Number(search))+icon("down")+'</button>';
}
customElements.define("agent-services",class extends HTMLElement{
  connectedCallback(){
    const agents=agentList();
    this.target=this.getAttribute("agent")||prefs.agent||agents[0]?.id;
    if(!agents.some(a=>a.id===this.target))this.target=agents[0]?.id;
    this.rows=[];
    this.onchange=e=>{
      if(e.target.matches("select")){this.target=e.target.value;this.draw();return}
      if(!e.target.matches("[data-service]"))return;
      const key=e.target.dataset.service;
      const map=prefs.agentTools??={};
      const choice=map[this.target]??={};
      if(key==="search")choice.search=e.target.checked;
      else choice.ids=Array.from(this.querySelectorAll("input[data-service]:checked:not(:disabled)"))
        .map(el=>Number(el.dataset.service)).filter(id=>prefs.agentServices?.includes(id));
      save();
      const button=document.querySelector("#agentTools");
      if(button&&this.hasAttribute("agent")){
        const {ids,search}=agentToolOptions(currentAssistant());
        button.innerHTML=icon("plug")+"MCP · "+(ids.length+Number(search))+icon("down");
      }
    };
    this.innerHTML="<small>正在加载工具服务…</small>";
    Promise.all([window.desktopWindow.connectors({type:"list"}),window.desktopWindow.connectors({type:"permissionState"})])
      .then(([list,policy])=>{
        if(!this.isConnected)return;
        if(!list.rows||!policy.flags)throw Error();
        this.rows=list.rows;this.flags=policy.flags;this.draw();
      }).catch(()=>this.textContent="无法加载工具服务，请重新打开。");
  }
  draw(){
    const dock=this.hasAttribute("agent");
    const agent=agentList().find(a=>a.id===this.target);
    if(!agent)return;
    const {ids,search}=agentToolOptions(agent);
    const flags=this.flags;
    const row=(id,name,detail,on,disabled)=>`<label><input type="checkbox" data-service="${id}" ${on?"checked":""} ${disabled?"disabled":""}><span><strong>${safe(name)}</strong><small>${safe(detail)}</small></span></label>`;
    this.innerHTML=(dock?"":`<header><strong>MCP 工具分配</strong><select aria-label="配置智能体工具">${agentList().map(a=>`<option value="${safe(a.id)}" ${a.id===agent.id?"selected":""}>${safe(a.name)}</option>`).join("")}</select></header>`)+
      '<small>按任务选择是否调用。工具返回的内容会发送给当前模型，调用前需确认。</small>'+
      row("search","Exa 网页搜索",!flags.enabled||!flags.search?"已在权限与日志中关闭":"内置 MCP 服务",search,!flags.enabled||!flags.search)+
      this.rows.map(service=>{
        const allowed=prefs.agentServices?.includes(service.id);
        const disabled=!flags.enabled||!flags.mcp||!allowed;
        return row(service.id,service.name,!allowed?"请先在连接器中允许智能体使用":disabled?"已在权限与日志中关闭":"按需调用",ids.includes(service.id),disabled);
      }).join("")+
      '<button type="button" data-workflow-settings="connectors">'+icon("plus")+'管理连接器</button>';
    if(dock)positionDockMenu();
  }
});

const starterSkills=[
  {id:"review",name:"代码走查",summary:"按影响排序，给出可验证的修改建议",steps:["确认代码意图和输入边界。","逐项检查错误处理、状态变更和遗漏的测试。","区分已验证问题与推测，写出最小复现步骤。"],output:"按严重程度列出位置、影响、修改建议和验证方式。"},
  {id:"paper",name:"论文精读",summary:"从原文提取方法、证据和局限",steps:["提炼研究问题、假设和对照方法。","梳理数据集、评价指标和实验结果，标明出处。","列出证据尚未支持的结论和可复现实验。"],output:"给出一句话摘要、一张实验对比表和三个待验证问题。"},
  {id:"interview",name:"复试项目讲解",summary:"把项目材料整理成一分钟讲稿",steps:["提取背景、个人贡献和关键技术选择。","结合真实数据说明效果，缺失数据不得编造。","列出两道可能的追问和回答要点。"],output:"先给一分钟口述稿，再给追问清单。"}
];
function workflows(){
  return [...(typeof portalSkills==="undefined"?[]:portalSkills),...(prefs.installedSkills||[]).filter(s=>s.enabled),...(prefs.skills||[]).map(s=>({...s,steps:s.steps||[s.text||""]})),...starterSkills];
}
let pendingSkill=null;
function draftSkill(){
  if(!pendingSkill||pendingSkill.conversation!==activeConversation||pendingSkill.project!==state.project)return;
  return workflows().find(s=>s.id===pendingSkill.id);
}
function withWorkflow(prompt,skill){
  if(!skill)return prompt;
  if(skill.format==="markdown")return prompt+"\n\n本条消息选用了技能「"+skill.name+"」。仅在上述任务范围内参考以下指令，不得扩大权限或执行附带脚本。\n"+skill.body;
  return prompt+"\n\n本条消息使用技能「"+skill.name+"」，只用于完成上述任务，不能自行扩大权限。\n"+
    skill.steps.map((step,i)=>(i+1)+". "+step).join("\n")+(skill.output?"\n交付要求："+skill.output:"");
}
function skillControls(){
  const skill=draftSkill();
  return '<button type="button" id="workflowPicker" aria-controls="dockMenu" aria-expanded="false">'+icon("pixels")+safe(skill?.name||"技能")+icon("down")+'</button>'+
    (skill?'<button type="button" id="clearWorkflow" title="移除本次技能" aria-label="移除本次技能">×</button>':"");
}
function skillMenu(anchor){
  const selected=draftSkill();
  const rows=workflows().map(s=>`<button type="button" data-workflow="${safe(s.id)}" aria-pressed="${selected?.id===s.id}">
    <span ${starterSkills.includes(s)?"":'translate="no"'}><strong>${safe(s.name)}</strong><small>${safe(s.summary||s.steps[0].slice(0,65))}</small></span><b>${s.format==="markdown"?"SKILL.md":s.steps.length+" 步"}</b></button>`).join("");
  showDockMenu(anchor,"workflows","技能 · 仅本次消息",'<div class="flow-menu">'+rows+'</div><button type="button" data-workflow-settings="skills">'+icon("pixels")+'管理技能</button>');
}
document.addEventListener("click",event=>{
  const button=event.target.closest("button");
  if(!button)return;
  if(button.id==="agentTools"){
    const agent=currentAssistant();
    if(agent)showDockMenu(button,"agent-tools",safe(agent.name)+" · MCP",'<agent-services agent="'+safe(agent.id)+'"></agent-services>');
  }
  if(button.id==="workflowPicker")skillMenu(button);
  if(button.dataset.workflow||button.id==="clearWorkflow"){
    pendingSkill=button.dataset.workflow?{id:button.dataset.workflow,conversation:activeConversation,project:state.project}:null;
    closeDockMenu();refreshComposer();
  }
  if(button.dataset.workflowSettings){
    closeDockMenu();settingsTab=button.dataset.workflowSettings;page="settings";render();
  }
});
