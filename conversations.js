let activeConversation=null;
let conversationQuery="";
let conversationCategory="";
let conversationView="active";
const conversationPageSize=20;
const timelineLimits=new Map();
let sidebarLimit=conversationPageSize;
const conversationMenu=document.createElement("section");
conversationMenu.id="conversationActions";
conversationMenu.className="conversation-menu";
conversationMenu.setAttribute("aria-label","对话操作");
conversationMenu.hidden=true;
document.body.append(conversationMenu);
const conversationReduceMotion=matchMedia("(prefers-reduced-motion: reduce)");
let conversationAnchor=null,conversationAnimation=null;

function positionConversationMenu(){
  if(!conversationAnchor?.isConnected)return;
  const anchor=conversationAnchor.getBoundingClientRect();
  const width=154, margin=8, gap=6;
  const left=Math.max(margin,Math.min(anchor.right+gap,innerWidth-width-margin));
  const above=anchor.top+conversationMenu.offsetHeight>innerHeight-margin;
  conversationMenu.style.left=left+"px";
  conversationMenu.style.top=Math.max(margin,above?anchor.bottom-conversationMenu.offsetHeight:anchor.top)+"px";
  conversationMenu.style.transformOrigin=(left>anchor.right?"left":"right")+" "+(above?"bottom":"top");
}
function motionConversationMenu(open){
  const animation=conversationAnimation;
  const start=animation?{opacity:getComputedStyle(conversationMenu).opacity,transform:getComputedStyle(conversationMenu).transform}:null;
  animation?.cancel();
  conversationAnimation=null;
  if(conversationReduceMotion.matches||typeof conversationMenu.animate!=="function"){
    conversationMenu.hidden=!open;
    return;
  }
  const expanded={opacity:1,transform:"none"};
  const folded={opacity:0,transform:"translateX(-7px) scale(.96)"};
  const next=conversationMenu.animate([start||(open?folded:expanded),open?expanded:folded],{
    duration:open?210:145,easing:open?"cubic-bezier(.17,.78,.24,1)":"ease-in",fill:"both"
  });
  conversationAnimation=next;
  next.finished.then(()=>{
    if(conversationAnimation!==next)return;
    conversationAnimation=null;
    if(!open)conversationMenu.hidden=true;
    next.cancel();
  }).catch(()=>{});
}
function closeConversationMenu(restoreFocus=false){
  if(!conversationAnchor)return;
  const anchor=conversationAnchor;
  conversationAnchor=null;
  anchor.setAttribute("aria-expanded","false");
  if(restoreFocus&&anchor.isConnected)anchor.focus({preventScroll:true});
  conversationMenu.inert=true;
  motionConversationMenu(false);
}
function showConversationMenu(button){
  if(conversationAnchor===button){closeConversationMenu(true);return}
  closeConversationMenu();
  const item=state.conversations.find(row=>row.id===button.dataset.conversationMenu);
  if(!item)return;
  conversationAnchor=button;
  conversationMenu.innerHTML=[
    ["rename","重命名","edit"],["category","设置分类","assets"],
    [item.status==="archived"?"unarchive":"archive",item.status==="archived"?"取消归档":"归档","archive"],
    ["delete","删除","bin"]
  ].map(([action,label,glyph])=>'<button type="button" data-conversation-action="'+action+'" data-conversation-id="'+item.id+'">'+icon(glyph)+'<span>'+label+'</span></button>').join("");
  conversationMenu.hidden=false;
  conversationMenu.inert=false;
  button.setAttribute("aria-expanded","true");
  positionConversationMenu();
  motionConversationMenu(true);
  conversationMenu.querySelector("button").focus({preventScroll:true});
}
window.addEventListener("resize",positionConversationMenu);
document.addEventListener("scroll",positionConversationMenu,{capture:true,passive:true});

function conversationId(){
  return crypto.randomUUID?.()||Date.now()+"-"+Math.random().toString(36).slice(2);
}
function initializeConversations(){
  let interrupted=false;
  for(const job of state.jobs){
    if(job.status==="回复中"){
      job.status="回复中断";
      job.error="页面已重新加载。";
      interrupted=true;
      continue;
    }
    if(job.status!=="生成中")continue;
    job.status="生成中断";
    job.answer="页面已重新加载，无法继续接收这次生成的结果。";
    interrupted=true;
  }
  if(interrupted)save();
  if(Array.isArray(state.conversations))return;
  state.conversations=[];
  const prior=state.jobs.filter(job=>job.project===0&&job.mode==="chat"&&!job.conversation);
  if(prior.length){
    const id=conversationId();
    state.conversations.push({id,title:"早期对话",category:"",status:"active",updated:Date.now()});
    prior.forEach(job=>job.conversation=id);
    save();
  }
}
function currentConversation(){
  return state.conversations.find(item=>item.id===activeConversation&&item.status!=="deleted");
}
function recordConversation(job,prompt,conversation=currentConversation(),activate=true){
  let item=conversation;
  const useArchived=item?.status==="archived"&&(job.mode==="image"||job.mode==="video");
  if(item?.status!=="active"&&!useArchived){
    item={id:conversationId(),title:(prompt||job.title).replace(/\s+/g," ").slice(0,42),category:"",status:"active",updated:Date.now()};
    state.conversations.unshift(item);
    if(activate){activeConversation=item.id;conversationView="active";conversationCategory="";conversationQuery="";}
  }
  item.updated=Date.now();
  job.conversation=item.id;
}
function newConversation(){
  activeConversation=null;
  closeConversationMenu();
  conversationView="active";
  page="home";mode="chat";modelChoice.chat=modelPreferences().defaultId;draft="";beforePolish=null;file=null;
  clearReference();render();$("#prompt").focus();
}
function conversationSidebar(){
  return '<div class="conversation-heading"><h2>对话</h2></div><div class="conversation-search">'+icon("search")+'<input type="search" id="conversationSearch" aria-label="搜索对话" placeholder="搜索对话" value="'+safe(conversationQuery)+'"></div>'
    +'<div class="conversation-controls" role="group" aria-label="对话列表"><button type="button" data-conversation-view="active" aria-pressed="'+(conversationView==="active")+'">全部</button><button type="button" data-conversation-view="archived" aria-pressed="'+(conversationView==="archived")+'">已归档</button></div>'
    +'<div id="conversationCategories"></div><div id="conversationList" class="conversation-list"></div>';
}
function updateConversationSidebar(){
  closeConversationMenu();
  const list=$("#conversationList");
  if(!list)return;
  const visible=state.conversations.filter(item=>item.status===conversationView);
  const categories=[...new Set(visible.map(item=>item.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh-CN"));
  if(conversationCategory&&!categories.includes(conversationCategory))conversationCategory="";
  const query=conversationQuery.trim().toLocaleLowerCase();
  $("#conversationCategories").innerHTML=categories.length?'<select id="conversationCategory" aria-label="筛选对话分类"><option value="">所有分类</option>'+categories.map(category=>'<option value="'+safe(category)+'" '+(category===conversationCategory?'selected':'')+'>'+safe(category)+'</option>').join("")+'</select>':"";
  const rows=visible.filter(item=>{
    if(conversationCategory&&item.category!==conversationCategory)return false;
    if(!query)return true;
    return [item.title,item.category,...state.jobs.filter(job=>job.conversation===item.id).map(job=>job.prompt||job.result)].join(" ").toLocaleLowerCase().includes(query);
  }).sort((a,b)=>b.updated-a.updated);
  const scroll=list.scrollTop;
  const today=new Date();
  today.setHours(0,0,0,0);
  const yesterday=new Date(today);
  yesterday.setDate(yesterday.getDate()-1);
  let previousGroup="";
  list.innerHTML=rows.slice(0,sidebarLimit).map(item=>{
    const group=item.updated>=today.getTime()?"今天":item.updated>=yesterday.getTime()?"昨天":"更早";
    const heading=group===previousGroup?"":'<h3 class="conversation-period">'+group+'</h3>';
    previousGroup=group;
    return heading+'<div class="conversation-row"><div class="conversation-row-inner"><button type="button" class="conversation-entry" data-open-conversation="'+item.id+'" '+(item.id===activeConversation&&page==="home"?'aria-current="true"':'')+'>'+icon("chat")+'<span><strong class="conversation-title" title="'+safe(item.title)+'"><span>'+safe(item.title)+'</span></strong>'+(item.category?'<small>'+safe(item.category)+'</small>':'')+'</span></button><button type="button" class="conversation-more" data-conversation-menu="'+item.id+'" aria-label="'+safe(item.title)+'的操作" aria-controls="conversationActions" aria-expanded="false">···</button></div></div>';
  }).join("")||'<p class="conversation-empty">'+(query?"没有匹配的对话。":conversationView==="archived"?"还没有归档对话。":"开始新对话后会显示在这里。")+'</p>';
  if(rows.length>sidebarLimit)list.insertAdjacentHTML("beforeend",'<button type="button" class="older-conversations" id="loadOlderConversations">加载更多对话</button>');
  list.scrollTop=scroll;
}
function loadOlderConversations(){
  if(!$("#loadOlderConversations"))return;
  sidebarLimit+=conversationPageSize;
  updateConversationSidebar();
}
function bindConversationListScroll(){
  const list=$("#conversationList");
  list.addEventListener("scroll",()=>{
    if(list.scrollTop>0&&list.scrollHeight-list.clientHeight-list.scrollTop<24)loadOlderConversations();
  },{passive:true});
}
function conversationTimeline(item){
  const messages=state.jobs.filter(job=>job.conversation===item.id);
  const limit=timelineLimits.get(item.id)||conversationPageSize;
  return '<section class="conversation-timeline"><header><div><h1>'+safe(item.title)+'</h1><p>'+safe([item.category,item.status==="archived"?"已归档":""].filter(Boolean).join(" · "))+'</p></div></header>'
    +(messages.length>limit?'<button type="button" class="older-conversations" id="loadOlderMessages">加载更早记录</button>':"")
    +'<div class="conversation-messages">'+messages.slice(0,limit).reverse().map(conversationExchange).join("")+'</div></section>';
}
const chatMarkdown = window.markdownit?.({html:false, breaks:true}).disable("image");
if(chatMarkdown && window.katex && typeof texmath !== "undefined"){
  chatMarkdown.use(texmath,{engine:katex,delimiters:["dollars","brackets"]});
  function renderFormula(tokens,index){
    const token=tokens[index];
    const display=token.type!=="math_inline";
    try{
      const math=katex.renderToString(token.content,{displayMode:display,output:"mathml",trust:false,throwOnError:true,maxSize:20,maxExpand:500});
      return display?'<span class="display-formula">'+math+'</span>':math;
    }catch{
      return '<code>'+chatMarkdown.utils.escapeHtml(token.content)+'</code>';
    }
  }
  for(const type of ["math_inline","math_inline_double","math_block","math_block_eqno"])
    chatMarkdown.renderer.rules[type]=renderFormula;
}
function messageMarkup(value){
  const source=String(value??"");
  return '<div class="message-markdown">'+(chatMarkdown?chatMarkdown.render(source):'<pre>'+safe(source)+'</pre>')+'</div>';
}
function conversationExchange(job){
  return '<article class="conversation-exchange"><div class="conversation-user">'+messageMarkup(job.prompt||job.title)+'</div>'+conversationAnswer(job)+'</article>';
}
function workspaceAtLatest(scroller){
  return scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop<28;
}
function loadOlderMessages(scroller){
  const item=currentConversation();
  const button=scroller?.querySelector("#loadOlderMessages");
  if(!item||!button)return;
  const messages=state.jobs.filter(job=>job.conversation===item.id);
  const limit=timelineLimits.get(item.id)||conversationPageSize;
  const next=limit+conversationPageSize;
  const stream=scroller.querySelector(".conversation-messages");
  const previousFirst=stream.firstElementChild;
  const previousTop=previousFirst?.getBoundingClientRect().top;
  timelineLimits.set(item.id,next);
  stream.insertAdjacentHTML("afterbegin",messages.slice(limit,next).reverse().map(conversationExchange).join(""));
  if(messages.length<=next)button.remove();
  if(previousFirst)scroller.scrollTop+=previousFirst.getBoundingClientRect().top-previousTop;
}
function bindWorkspaceScroll(scroller,item,savedPosition,toLatest){
  if(!item)return;
  scroller.scrollTop=toLatest||savedPosition===null?scroller.scrollHeight:savedPosition;
  let lastTop=scroller.scrollTop;
  scroller.addEventListener("scroll",()=>{
    const movingUp=scroller.scrollTop<lastTop;
    if(movingUp&&scroller.scrollTop<24)loadOlderMessages(scroller);
    lastTop=scroller.scrollTop;
  },{passive:true});
  scroller.addEventListener("wheel",event=>{
    if(event.deltaY<0&&scroller.scrollTop===0)loadOlderMessages(scroller);
  },{passive:true});
}
const generationProgress=new Map();

function generationPhaseLabel(job,phase){
  if(phase==="translating")return "正在转译提示词";
  if(phase==="cleaning")return "正在清理 Forge 缓存";
  if(phase==="sampling")return "正在初次采样";
  if(phase==="upscaling")return "正在放大底图";
  if(phase==="redrawing")return "正在高清重绘";
  if(phase==="reference-redraw")return "正在重绘参考图";
  return job.mode==="video"?"正在生成视频":"正在生成图片";
}

function generationProgressMarkup(job){
  const current=generationProgress.get(job.id);
  const percent=typeof current?.progress==="number"?Math.floor(current.progress*100):null;
  const label=generationPhaseLabel(job,current?.phase);
  return '<div class="generation-progress" role="status"><div class="generation-shimmer" aria-hidden="true">'+icon(job.mode)+'</div>'+
    '<div class="generation-progress-label"><span>'+label+'</span>'+(percent===null?"":'<span>'+percent+'%</span>')+'</div>'+
    '<progress aria-label="'+label+'" max="100"'+(percent===null?"":' value="'+percent+'"')+'></progress></div>';
}

function generationImageMarkup(job,url,index){
  const attributes=' data-generation-image="'+safe(job.id)+'" data-output="'+index+'"';
  const number=index+1;
  const {width,height}=job.dimensions||{};
  const dimensions=Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0
    ?' width="'+width+'" height="'+height+'"':"";
  return '<div class="generation-image-card">'+
    '<button type="button" class="generation-image-preview" data-preview-generation'+attributes+' aria-label="放大图片 '+number+'" aria-haspopup="dialog">'+
    '<img src="'+safe(url)+'" alt="生成图片 '+number+'" loading="lazy"'+dimensions+'></button>'+
    '<button type="button" class="dock-control generation-image-download" data-download-generation'+attributes+' aria-label="下载图片 '+number+'">下载图片</button></div>';
}

function generationMediaMarkup(job){
  const removed=generatedAssetRemoval(job.id);
  if(removed)return '<p class="dialog-note">'+(removed==="expired"?"生成媒体已到期清理。":"生成媒体已移入回收站。")+'</p>';
  const outputs=generatedMedia.get(job.id)||[];
  const format=/^data:image\/(png|jpeg|webp);/i.exec(outputs[0]||"")?.[1]?.toUpperCase()||
    (job.parameters?.format==="跟随 Forge"?null:job.parameters?.format);
  const details=[job.dimensions?.referenceRedraw?"图生图":null,job.dimensions?.width&&job.dimensions?.height?job.dimensions.width+' × '+job.dimensions.height:null,
    job.parameters?.ratio,job.parameters?.resolution,job.parameters?.seconds,format,job.dimensions?.sampler,
    job.dimensions?.baseWidth&&job.dimensions?.baseHeight?"底图 "+job.dimensions.baseWidth+" × "+job.dimensions.baseHeight:null,
    job.dimensions?.upscale?job.dimensions.upscaler+" · "+job.dimensions.upscale+"×":null,
    Number.isFinite(job.dimensions?.denoising)?"重绘幅度 "+job.dimensions.denoising:null,
    outputs.length?outputs.length+(job.mode==="image"?" 张":" 条"):null].filter(Boolean);
  const media=outputs.map((url,index)=>job.mode==="image"
    ?generationImageMarkup(job,url,index)
    :'<video controls playsinline preload="metadata" src="'+safe(url)+'"></video>').join("");
  return (media?'<div class="generation-results">'+media+'</div>':'<p class="dialog-note">媒体结果暂不可预览。</p>')+
    '<div class="generation-parameters">'+details.map(value=>'<span>'+safe(value)+'</span>').join("")+'</div>'+
    (job.cleanupWarning?'<p class="dialog-note">'+safe(job.cleanupWarning)+'</p>':"");
}

function conversationAnswer(job){
  const body=job.status==="生成中"?generationProgressMarkup(job):
    job.status==="已生成"?generationMediaMarkup(job):job.mode==="chat"?messageMarkup(job.answer||job.result||"")+(job.status==="回复中"?'<small class="dialog-note">正在回复…</small>':job.error?'<small class="dialog-note">'+safe(job.error)+'</small>':""):'<pre>'+safe(job.answer||job.result)+'</pre>';
  return '<div class="conversation-answer" data-generation-answer="'+safe(job.id)+'"><strong>'+safe(job.modelName||"AI 对话")+'</strong>'+body+'</div>';
}

function refreshGenerationAnswer(job){
  const answer=$('[data-generation-answer="'+CSS.escape(job.id)+'"]');
  if(answer){
    const scroller=answer.closest(".workspace-scroll");
    const pin=scroller&&workspaceAtLatest(scroller);
    answer.outerHTML=conversationAnswer(job);
    if(pin)scroller.scrollTop=scroller.scrollHeight;
  }
}

async function watchGeneration(job){
  while(job.status==="生成中"){
    await new Promise(resolve=>setTimeout(resolve,1000));
    if(job.status!=="生成中")break;
    try{
      const response=await fetch("/api/generate/progress/"+encodeURIComponent(job.id),{signal:AbortSignal.timeout(3000)});
      if(!response.ok)continue;
      const data=await response.json();
      if(job.status!=="生成中")break;
      const previous=generationProgress.get(job.id);
      if(previous?.phase===data.phase&&previous?.progress===data.progress)continue;
      generationProgress.set(job.id,data);
      const progress=$('[data-generation-answer="'+CSS.escape(job.id)+'"] .generation-progress');
      if(progress){
        const percent=typeof data.progress==="number"?Math.floor(data.progress*100):null;
        const label=generationPhaseLabel(job,data.phase);
        progress.querySelector(".generation-progress-label").textContent=label+(percent===null?"":" · "+percent+"%");
        const bar=progress.querySelector("progress");
        bar.setAttribute("aria-label",label);
        if(percent===null)bar.removeAttribute("value");
        else bar.value=percent;
      }
    }catch{}
  }
}

document.addEventListener("click",async event=>{
  const button=event.target.closest("[data-generation-image]");
  if(!button||button.disabled)return;
  const id=button.dataset.generationImage;
  const index=Number(button.dataset.output);
  const url=generatedMedia.get(id)?.[index];
  if(!url)return;
  if(button.hasAttribute("data-preview-generation")){
    const title="生成图片 "+(index+1);
    openDialog(title,'<img class="generation-enlarged" src="'+safe(url)+'" alt="'+title+'">',close);
    return;
  }
  if(!button.hasAttribute("data-download-generation"))return;
  button.disabled=true;
  let temporaryUrl;
  try{
    const response=await fetch(url);
    if(!response.ok)throw new Error("下载失败");
    const file=await response.blob();
    const extension={"image/png":"png","image/jpeg":"jpg","image/webp":"webp"}[file.type]||
      (/\.(png|jpe?g|webp)$/i.exec(new URL(url).pathname)?.[1]||"png");
    temporaryUrl=URL.createObjectURL(file);
    const link=document.createElement("a");
    link.href=temporaryUrl;
    link.download="deskflow-"+id.slice(0,8)+"-"+(index+1)+"."+extension;
    link.click();
  }catch{
    const link=document.createElement("a");
    link.href=url;link.target="_blank";link.rel="noopener noreferrer";link.click();
    notify("源站限制直接下载，请在打开的图片中另存。");
  }finally{
    button.disabled=false;
    if(temporaryUrl)setTimeout(()=>URL.revokeObjectURL(temporaryUrl),10000);
  }
});
function conversationTrash(){
  const deleted=state.conversations.filter(item=>item.status==="deleted").sort((a,b)=>b.updated-a.updated);
  const rows=deleted.map(item=>'<div class="trash-category">'+icon("chat")+'<div><strong>'+safe(item.title)+
    '</strong></div><button type="button" class="dock-control" data-restore-conversation="'+safe(item.id)+'">恢复</button></div>').join("");
  return '<section class="settings-directory-group">'+settingsGroupHeading("已删除对话","chat")+
    '<div class="settings-trash-list">'+(rows||'<p class="settings-empty-row">暂无已删除的对话。</p>')+'</div></section>';
}
function changeConversationStatus(item,status){
  item.status=status;
  item.updated=Date.now();
  if(status==="deleted"&&activeConversation===item.id)activeConversation=null;
  closeConversationMenu();
  save();render();
}
function showConversationEditor(item,action){
  const category=action==="category";
  openDialog(category?"设置分类":"重命名对话",
    '<label for="conversationEdit">'+(category?"分类名称（留空可移除）":"对话名称")+'</label><input class="dialoginput" id="conversationEdit" maxlength="'+(category?30:80)+'" value="'+safe(category?item.category:item.title)+'">',
    '<button type="button" data-close-conversation-dialog>取消</button><button type="submit" class="primary" value="conversation-edit" data-conversation-id="'+item.id+'" data-edit-conversation="'+action+'">保存</button>');
  $("#conversationEdit").focus();
}
function submitConversationEdit(event){
  event.preventDefault();
  const item=state.conversations.find(row=>row.id===event.submitter.dataset.conversationId);
  const value=$("#conversationEdit").value.trim();
  if(!item)return;
  if(event.submitter.dataset.editConversation==="rename"){
    if(!value){notify("请输入对话名称");$("#conversationEdit").focus();return}
    item.title=value;
  }else item.category=value;
  closeConversationMenu();
  save();$("#dialog").close();render();
}
document.addEventListener("input",event=>{
  if(event.target.id!=="conversationSearch")return;
  conversationQuery=event.target.value;sidebarLimit=conversationPageSize;closeConversationMenu();updateConversationSidebar();
});
document.addEventListener("change",event=>{
  if(event.target.id!=="conversationCategory")return;
  conversationCategory=event.target.value;sidebarLimit=conversationPageSize;closeConversationMenu();updateConversationSidebar();
  $("#conversationCategory")?.focus({preventScroll:true});
});
document.addEventListener("keydown",event=>{
  if(!conversationAnchor)return;
  if(event.key==="Escape"&&!$("#dialog").open){
    event.preventDefault();closeConversationMenu(true);
  }
  if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)&&conversationMenu.contains(event.target)){
    const buttons=[...conversationMenu.querySelectorAll("button")];
    const index=buttons.indexOf(document.activeElement);
    event.preventDefault();
    buttons[event.key==="Home"?0:event.key==="End"?buttons.length-1:(index+(event.key==="ArrowDown"?1:buttons.length-1))%buttons.length].focus();
  }
});
document.addEventListener("click",event=>{
  const button=event.target.closest("button"), data=button?.dataset;
  if(conversationAnchor&&!event.composedPath().includes(conversationMenu)&&!event.target.closest(".conversation-more"))closeConversationMenu();
  if(!button)return;
  if(button.id==="loadOlderMessages")loadOlderMessages(button.closest(".workspace-scroll"));
  if(button.id==="loadOlderConversations")loadOlderConversations();
  if(button.id==="newChat"||button.id==="brandIcon")newConversation();
  if(data.openConversation){
    activeConversation=data.openConversation;
    page="home";mode="chat";draft="";beforePolish=null;file=null;
    clearReference();render();window.scrollTo(0,0);
  }
  if(data.conversationView){
    conversationView=data.conversationView;conversationCategory="";sidebarLimit=conversationPageSize;closeConversationMenu();
    document.querySelectorAll("[data-conversation-view]").forEach(control=>control.setAttribute("aria-pressed",String(control.dataset.conversationView===conversationView)));
    updateConversationSidebar();
  }
  if(data.conversationMenu)showConversationMenu(button);
  const action=data.conversationAction;
  if(action){
    closeConversationMenu(true);
    const item=state.conversations.find(row=>row.id===data.conversationId);
    if(!item)return;
    if(action==="rename"||action==="category")showConversationEditor(item,action);
    if(action==="archive"||action==="unarchive"){
      if(activeConversation===item.id)activeConversation=null;
      changeConversationStatus(item,action==="archive"?"archived":"active");
      notify(action==="archive"?"已归档":"已取消归档");
    }
    if(action==="delete")openDialog("删除对话",'<p>将「'+safe(item.title)+'」移到回收站？之后可从设置恢复。</p>',
      '<button type="button" data-close-conversation-dialog>取消</button><button type="button" class="primary" data-delete-conversation="'+item.id+'">删除</button>');
  }
  if(button.hasAttribute("data-close-conversation-dialog"))$("#dialog").close();
  if(data.deleteConversation||data.restoreConversation){
    const item=state.conversations.find(row=>row.id===(data.deleteConversation||data.restoreConversation));
    if(!item)return;
    if($("#dialog").open)$("#dialog").close();
    if(data.deleteConversation){
      item.previousStatus=item.status;
      changeConversationStatus(item,"deleted");notify("已将对话移入回收站");
    }else{
      changeConversationStatus(item,item.previousStatus==="archived"?"archived":"active");notify("对话已恢复");
    }
  }
});


const titleMotionPreference=matchMedia("(prefers-reduced-motion: reduce)");
const titleAnimations=new WeakMap();
function startTitleScroll(entry){
  if(titleMotionPreference.matches||titleAnimations.has(entry))return;
  const mask=entry.querySelector(".conversation-title");
  const content=mask?.firstElementChild;
  if(!content||typeof content.animate!=="function")return;
  const distance=Math.ceil(content.getBoundingClientRect().width-mask.clientWidth);
  if(distance<2)return;
  mask.classList.add("is-scrolling");
  const duration=Math.max(900,distance*28);
  const animation=content.animate([
    {transform:"translateX(0)",offset:0},
    {transform:"translateX(0)",offset:350/(duration+350)},
    {transform:"translateX(-"+(distance+1)+"px)",offset:1}
  ],{duration:duration+350,easing:"linear",fill:"forwards"});
  titleAnimations.set(entry,animation);
}
function stopTitleScroll(entry){
  const animation=titleAnimations.get(entry);
  if(!animation)return;
  animation.cancel();
  titleAnimations.delete(entry);
  entry.querySelector(".conversation-title")?.classList.remove("is-scrolling");
}
document.addEventListener("pointerover",event=>{
  const entry=event.target.closest(".conversation-entry");
  if(entry&&!entry.contains(event.relatedTarget)&&event.pointerType!=="touch")startTitleScroll(entry);
});
document.addEventListener("pointerout",event=>{
  const entry=event.target.closest(".conversation-entry");
  if(entry&&!entry.contains(event.relatedTarget)&&document.activeElement!==entry)stopTitleScroll(entry);
});
document.addEventListener("focusin",event=>{
  if(event.target.matches(".conversation-entry:focus-visible"))startTitleScroll(event.target);
});
document.addEventListener("focusout",event=>{
  if(event.target.matches(".conversation-entry")&&!event.target.matches(":hover"))stopTitleScroll(event.target);
});
titleMotionPreference.addEventListener("change",event=>{
  if(event.matches)document.querySelectorAll(".conversation-entry").forEach(stopTitleScroll);
});
function initializeSidebarToggle(){
  const shell=document.querySelector(".shell");
  const sidebar=$("#conversationSidebar");
  const collapse=$("#collapseSidebar"),expand=$("#expandSidebar");
  const storageKey="deskflow-sidebar-collapsed";
  function setCollapsed(collapsed,updateFocus){
    closeConversationMenu();
    shell.classList.toggle("sidebar-collapsed",collapsed);
    collapse.setAttribute("aria-expanded",String(!collapsed));
    expand.setAttribute("aria-expanded",String(!collapsed));
    expand.hidden=!collapsed;
    if(collapsed && updateFocus)expand.focus({preventScroll:true});
    sidebar.inert=collapsed;
    if(!collapsed && updateFocus)collapse.focus({preventScroll:true});
  }
  collapse.innerHTML=icon("collapse");
  expand.innerHTML=icon("expand");
  const narrow=matchMedia("(max-width:620px)");
  let stored=false;
  try{const value=localStorage.getItem(storageKey);if(value!==null)stored=value==="1"}catch{}
  const adaptSidebar=()=>setCollapsed(narrow.matches || stored,false);
  adaptSidebar();
  narrow.addEventListener("change",adaptSidebar);
  const change=collapsed=>{
    setCollapsed(collapsed,true);
    if(narrow.matches)return;
    stored=collapsed;
    try{localStorage.setItem(storageKey,collapsed?"1":"0")}catch{}
  };
  collapse.addEventListener("click",()=>change(true));
  expand.addEventListener("click",()=>change(false));
}
