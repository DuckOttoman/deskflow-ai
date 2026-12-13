// User-installed portals. No institution details or credentials in the client bundle.
let portalList=[],portalSkills=[],portalId="";
const portalReady=window.desktopWindow?.privatePortal?.("list").then(({rows,skills})=>{
  portalList=rows;
  portalId=rows[0]?.id||"";
  portalSkills=skills.map(({id,source})=>{
    const item=parseSkillMarkdown(source);
    return {...item,id:"portal:"+id,portal:true,name:item.body.split("\n")[0].replace(/^#\s*/,""),steps:[item.body]};
  });
}).catch(()=>notify("本地连接器配置无效"));


function portalCatalog(school){
  return {id:"campusQuery",name:"校园查询",description:school.name+"，查询本人教务信息。grades 成绩，rank 官方排名，schedule 当前课表，rules 制度。仅用户明确请求时调用。不要索取账号密码。无结果不得猜测。",
    schema:{type:"object",required:["topic"],properties:{topic:{type:"string",enum:["grades","rank","schedule","rules"]}},additionalProperties:false}};
}
customElements.define("private-portals",class extends HTMLElement{
  async connectedCallback(){
    await portalReady;
    if(!this.isConnected||!portalList.length)return;
    this.draw();
    this.onclick=async e=>{
      const b=e.target.closest("button");
      if(!b)return;
      const d=b.dataset,id=portalId;
      if(d.school){portalId=d.school;this.draw();return}
      if(d.portalSkill){
        if(chatPending||draft.trim()||file||referenceImage||referenceVideo)return notify("请先完成当前任务或保存草稿");
        newConversation();
        pendingSkill={id:d.portalSkill,conversation:activeConversation,project:state.project,school:id};
        refreshComposer();return;
      }
      b.disabled=true;
      try{
        if(d.clear!==undefined)await window.desktopWindow.privatePortal("clear",id);
        if(d.link!==undefined)await window.desktopWindow.privatePortal("open",id,Number(d.link));
      }catch{notify("页面未打开，请检查学校网络和网页权限")}
      finally{if(this.isConnected)this.draw()}
    };
  }
  async draw(){
    const sessions=await window.desktopWindow.privatePortal("sessions");
    const p=portalList.find(p=>p.id===portalId);
    if(!p)return;
    const btn=(key,value,label,on=false)=>'<button type="button" data-'+key+'="'+safe(String(value))+'" aria-pressed="'+on+'">'+safe(label)+'</button>';
    this.innerHTML='<section class="portal-panel"><header>'+icon("globe")+'<strong>本地连接器</strong>'+btn("clear","","退出并清除登录会话")+'</header>'+
      '<nav>'+portalList.map(s=>btn("school",s.id,s.name,p===s)).join("")+'</nav>'+
      '<div class="portal-links">'+p.links.map((l,i)=>btn("link",i,l.label+" ↗")).join("")+'</div>'+
      '<p>'+(sessions.includes(p.id)?"认证窗口已打开，登录状态以学校页面为准。":"尚未打开认证窗口。")+'在官网输入学号和密码，登录后保留窗口。返回工作台选择智能体，直接询问成绩、排名、课表或制度。查询结果经确认才会发送给模型。</p>'+
      '<div class="portal-links">'+portalSkills.map(s=>btn("portal-skill",s.id,s.name)).join("")+'</div></section>';
  }
});
