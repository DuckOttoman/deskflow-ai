const modelPrefKey="deskflow-nvidia-models-v1";
let nvidiaCatalogState="loading", modelFilter="";
let savedNvidiaModels=null;
try{savedNvidiaModels=JSON.parse(localStorage.getItem(modelPrefKey))}catch{}
const modelIdAliases={
  "nvidia/nemotron-3.5-lightning-30b-a3b":"nemotron",
  "deepseek-ai/deepseek-v4-flash":"deepseek",
  "deepseek-ai/deepseek-v4.1-flash":"deepseek-v41",
  "moonshotai/kimi-k3.1-pro":"kimi",
  "z-ai/glm-5.3-flash":"glm",
  "openai/gpt-oss-20b":"gpt",
  "meta/muse-glimmer-30b":"muse",
  "qwen/qwen3.5-122b-a10b":"qwen"
};
const preferredFamilies=[
  [/deepseek-v4[.-]1(?!.*flash)/i,/deepseek-v4[.-]1.*flash.*1017/i,/deepseek-v4[.-]1.*flash/i],
  [/kimi-k?3[._-]1(?!.*pro)/i,/kimi-k?3[._-]1.*pro/i]
];
function recommendedModelIds(){
  const selected=["nemotron","glm","gpt","muse","qwen"];
  for(const family of preferredFamilies){
    const matches=family.map(pattern=>modelCatalog.chat.find(row=>pattern.test(row[5]||row[1].replace(/\s+/g,"-")))?.[0]).filter(Boolean);
    // Prefer the explicit Flash revision to the unversioned Flash alias when both are listed.
    if(family===preferredFamilies[0]&&matches.length>=2){
      const flash1017=matches.find(id=>id.includes("1017"));
      if(flash1017)selected.push(...matches.filter(id=>id!=="deepseek-v41"));
      else selected.push(...matches);
    }else selected.push(...matches);
  }
  return [...new Set(selected)].filter(id=>modelCatalog.chat.some(row=>row[0]===id));
}
function modelPreferences(){
  if(managedModels)return {visible:modelCatalog.chat.map(row=>row[0]),defaultId:managedModels.defaults.chat};
  const ids=new Set(modelCatalog.chat.map(row=>row[0]));
  const chosen=Array.isArray(savedNvidiaModels?.visible)?savedNvidiaModels.visible.filter(id=>ids.has(id)):[];
  const visible=savedNvidiaModels&&chosen.length?chosen:recommendedModelIds();
  const defaultId=visible.includes(savedNvidiaModels?.defaultId)?savedNvidiaModels.defaultId:visible[0];
  return {visible,defaultId};
}
function visibleChatModels(){
  const allowed=modelPreferences().visible;
  return modelCatalog.chat.filter(row=>allowed.includes(row[0]));
}
function applyModelPreferences(draft){
  if(!draft.visible.length){notify("至少在对话菜单里保留一个模型");return false}
  const safeDraft={visible:[...draft.visible],defaultId:draft.visible.includes(draft.defaultId)?draft.defaultId:draft.visible[0]};
  try{localStorage.setItem(modelPrefKey,JSON.stringify(safeDraft))}catch{notify("未能保存模型设置");return false}
  savedNvidiaModels=safeDraft;
  if(!safeDraft.visible.includes(modelChoice.chat))modelChoice.chat=safeDraft.defaultId;
  return true;
}
function dynamicModelRow(id) {
  const [owner,name]=id.split("/");
  const provider={
    nvidia:["NVIDIA","N","#548518"],"deepseek-ai":["深度求索","D","#497cf1"],moonshotai:["月之暗面","K","#4d5b84"],
    openai:["OpenAI","◉","#24785e"],meta:["Meta","∞","#087bc9"],qwen:["阿里云","Q","#7950ce"],"z-ai":["智谱","智","#5678c5"]
  };
  const [label,mark,color]=provider[owner]||[owner,owner[0].toUpperCase(),"#5b726c"];
  return [id,name,label,mark,color,id];
}
async function loadNvidiaCatalog(){
  if(location.protocol==="file:"){nvidiaCatalogState="bundled";return}
  try{
    const response=await fetch("/api/models");
    const data=response.ok?await response.json():null;
    if(data?.managed){
      managedModels=data;
      for(const mode of ["chat","image","video"]){
        modelCatalog[mode]=data.models.filter(row=>row.mode===mode).map(row=>[
          row.id,row.label,row.provider+(row.protocol==="deskflow-chat"?" · 本机转发":row.source==="local"?" · 本地":" · 云端"),row.label[0],"#5b726c"
        ]);
        modelChoice[mode]=data.defaults[mode];
      }
      render();
      return;
    }
  }catch{}
  try{
    const response=await fetch("/api/chat/models");
    if(!response.ok)throw new Error();
    const data=await response.json();
    for(const row of modelCatalog.chat){
      const id=data.featured?.[row[0]];
      if(id)row[5]=id;
    }
    const seen=new Set(modelCatalog.chat.map(row=>row[0]));
    for(const id of data.models||[]){
      if(!/^[\w.-]+\/[\w.-]+$/.test(id)||/embedqa|detector|nvclip|riva-translate|gliner/i.test(id))continue;
      const alias=modelIdAliases[id]||id;
      if(seen.has(alias))continue;
      seen.add(alias);
      modelCatalog.chat.push(dynamicModelRow(id));
    }
    nvidiaCatalogState=data.live?"live":"bundled";
  }catch{nvidiaCatalogState="bundled"}
  if(!activeConversation && !draft && modelChoice.chat==="nemotron"){modelChoice.chat=modelPreferences().defaultId;if(page==="home"&&!dockAnchor)render()}
  if(page==="settings"){
    const info=$("#modelCatalogStatus");if(info)info.textContent=modelCatalogSummary();
    if(!modelSettingsDirty){modelSettingsDraft=modelPreferences();renderModelSettings();}
  }
}
let modelSettingsDraft=null;
let modelSettingsDirty=false;
function modelCatalogSummary(){
  return nvidiaCatalogState==="live"?"已加载 NVIDIA 模型目录。":nvidiaCatalogState==="loading"?"正在加载 NVIDIA 模型目录…":"当前显示内置的 NVIDIA 对话模型。";
}
let settingsTab="models";
function settingsCenter(){
  const models=settingsTab==="models";
  return '<section class="settings-center"><header class="settings-header"><h1 class="page-title">设置</h1></header>'
    + '<div class="settings-workspace"><nav class="settings-nav" aria-label="设置分类">'
    + [["models","模型服务","tool"],["recycle","回收站","bin"]].map(([id,label,glyph])=>'<button type="button" data-settings-tab="'+id+'" '+(settingsTab===id?'aria-current="page"':'')+'>'+icon(glyph)+'<span>'+label+'</span></button>').join("")
    + '</nav><div class="settings-view">'+(models?modelSettingsPage():settingsRecyclePage())+'</div></div></section>';
}
function settingsSectionTitle(title,description){
  return '<header class="settings-view-heading"><h2>'+title+'</h2><p>'+description+'</p></header>';
}
function settingsGroupHeading(title,glyph,description=""){
  return '<header class="settings-group-heading"><span class="settings-group-icon">'+icon(glyph)+'</span><div><h3>'+title+'</h3>'+
    (description?'<p>'+description+'</p>':'')+'</div></header>';
}
function settingsRecyclePage(){
  return '<section>'+settingsSectionTitle("回收站","在这里恢复已移除的资产、提示词分类和对话。")+
    '<div class="settings-directory recycle-directory">'+assetTrashSection()+settingsPage()+conversationTrash()+'</div></section>';
}
function managedModelDirectory(){
  const groups=[["chat","对话模型"],["image","图片模型"],["video","视频模型"]];
  return settingsSectionTitle("模型服务","可用模型和默认项由服务端管理员配置。")+
    '<div class="settings-directory">'+groups.map(([mode,label])=>{
      const rows=modelCatalog[mode];
      return '<section class="settings-directory-group">'+settingsGroupHeading(label,mode)+
        (rows.length?'<ul class="settings-model-list">'+rows.map(row=>
          '<li>'+providerIcon(row)+'<span class="settings-model-identity"><strong>'+safe(row[1])+'</strong><small>'+safe(row[2])+'</small></span>'+
          (row[0]===managedModels.defaults[mode]?'<span class="settings-default-label">默认模型</span>':'')+'</li>'
        ).join("")+'</ul>':'<p class="settings-empty-row">尚未配置'+label+'。</p>')+'</section>';
    }).join("")+'</div>';
}
function modelSettingsPage(){
  if(managedModels)return managedModelDirectory();
  if(!modelSettingsDirty||!modelSettingsDraft)modelSettingsDraft=modelPreferences();
  return settingsSectionTitle("模型服务","选择显示在对话菜单中的 NVIDIA 模型。")+
    '<div class="settings-model-layout"><section class="settings-surface catalog-surface">'
    + '<header class="settings-section-heading"><div><h2>NVIDIA 对话模型</h2><p id="modelCatalogStatus">'+modelCatalogSummary()+'</p></div><span class="settings-count" id="visibleModelCount"></span></header>'
    + '<label class="settings-search">'+icon("search")+'<input type="search" id="modelSettingsSearch" aria-label="搜索 NVIDIA 模型" placeholder="搜索模型或厂商" value="'+safe(modelFilter)+'"></label>'
    + '<div class="settings-list-head"><span>模型</span><span>显示在菜单</span></div><div id="modelSettingsList"></div></section>'
    + '<aside class="settings-surface model-summary"><header class="settings-section-heading"><div><h2>对话偏好</h2><p>新对话会使用这里选定的模型。</p></div></header>'
    + '<div class="default-model-preview" id="defaultModelPreview"></div><label class="default-model" for="defaultChatModel">新对话默认模型<select id="defaultChatModel"></select></label>'
    + '<div class="model-setting-actions"><span id="modelSettingsSaveState" role="status"></span><div><button type="button" class="dock-control" id="resetModelSettings">恢复推荐</button><button type="button" class="primary" id="saveModelSettings">保存设置</button></div></div></aside></div>';
}
function renderModelSummary(){
  const chosen=modelCatalog.chat.find(row=>row[0]===modelSettingsDraft.defaultId);
  $("#defaultModelPreview").innerHTML=chosen?providerIcon(chosen)+'<div><strong>'+safe(chosen[1])+'</strong><small>'+safe(chosen[2])+' · NVIDIA NIM</small></div>':'<p>请先勾选一个模型。</p>';
  $("#visibleModelCount").textContent=modelSettingsDraft.visible.length+" 个已启用";
  $("#modelSettingsSaveState").textContent=modelSettingsDirty?"有未保存更改":"已保存";
}
function renderModelSettings(){
  const list=$("#modelSettingsList");
  if(!list)return;
  const query=modelFilter.trim().toLocaleLowerCase();
  const rows=modelCatalog.chat.filter(row=>!query||row.join(" ").toLocaleLowerCase().includes(query));
  const visible=modelSettingsDraft.visible;
  const scroll=list.scrollTop;
  list.innerHTML=rows.map(row=>'<label class="model-setting-row">'+providerIcon(row)+'<span class="model-setting-name"><strong>'+safe(row[1])+'</strong><small>'+safe(row[2])+'</small></span><span class="model-setting-toggle"><input type="checkbox" aria-label="在菜单显示 '+safe(row[1])+'" data-model-visible="'+safe(row[0])+'" '+(visible.includes(row[0])?'checked':'')+'><span aria-hidden="true"></span></span></label>').join("")||'<p class="empty">没有匹配的模型。</p>';
  list.scrollTop=scroll;
  $("#defaultChatModel").innerHTML=modelCatalog.chat.filter(row=>visible.includes(row[0])).map(row=>'<option value="'+safe(row[0])+'" '+(row[0]===modelSettingsDraft.defaultId?'selected':'')+'>'+safe(row[1])+'</option>').join("");
  renderModelSummary();
}
document.addEventListener("input",event=>{
  if(event.target.id==="modelSettingsSearch"){modelFilter=event.target.value;renderModelSettings()}
});
document.addEventListener("change",event=>{
  const id=event.target.dataset.modelVisible;
  if(id){
    modelSettingsDirty=true;
    if(event.target.checked)modelSettingsDraft.visible.push(id);
    else modelSettingsDraft.visible=modelSettingsDraft.visible.filter(item=>item!==id);
    if(!modelSettingsDraft.visible.includes(modelSettingsDraft.defaultId))modelSettingsDraft.defaultId=modelSettingsDraft.visible[0];
    renderModelSettings();
    document.querySelector('[data-model-visible="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});
  }
  if(event.target.id==="defaultChatModel"){modelSettingsDirty=true;modelSettingsDraft.defaultId=event.target.value;renderModelSummary()}
});
document.addEventListener("click",event=>{
  const button=event.target.closest("button");
  const id=button?.id;
  if(button?.dataset.settingsTab){
    settingsTab=button.dataset.settingsTab;
    render();
    document.querySelector('[data-settings-tab="'+settingsTab+'"]')?.focus({preventScroll:true});
  }
  if(id==="resetModelSettings"){
    modelSettingsDraft={visible:recommendedModelIds(),defaultId:"nemotron"};
    modelSettingsDirty=true;renderModelSettings();
  }
  if(id==="saveModelSettings"&&applyModelPreferences(modelSettingsDraft)){
    modelSettingsDirty=false;renderModelSummary();notify("已保存对话模型设置");
  }
});
