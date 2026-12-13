const modelCatalog = {
  chat: [
    ["nemotron","Nemotron Lightning","NVIDIA","N","#548518"],
    ["deepseek-v41","DeepSeek V4.1 Flash","深度求索","D","#497cf1"],
    ["deepseek","DeepSeek V4 Flash","深度求索","D","#497cf1"],
    ["kimi","Kimi K3.1 Pro","月之暗面","K","#4d5b84"],
    ["glm","GLM 5.3 Flash","智谱","智","#5678c5"],
    ["gpt","GPT-OSS 20B","OpenAI","◉","#24785e"],
    ["muse","Muse Glimmer 30B","Meta","∞","#087bc9"],
    ["qwen","Qwen 3.5 122B","阿里云","Q","#7950ce"]
  ],
  image: [],
  video: []
};
let managedModels=null;
const resolutions=["分辨率","480P","720P","1080P","2K","4K"];
const redrawOptions=["重绘幅度","0.30","0.45","0.60","0.75","0.90"];
const parameterOptions = {
  image:{ratio:["比例","1:1","16:9","9:16","4:3","3:4"],resolution:resolutions,format:["格式","PNG","JPG","WebP"],count:["数量","1","2","3","4"]},
  video:{ratio:["比例","16:9","9:16","1:1"],resolution:resolutions,format:["格式","MP4","WebM"],count:["数量","1","2","3","4"],seconds:["时长","5 秒","10 秒","15 秒"]}
};
const modelChoice = {chat:"nemotron",image:null,video:null};
const generation = {
  image:{ratio:"1:1",resolution:"1080P",format:"PNG",count:"1",denoising:"0.60"},
  video:{ratio:"16:9",resolution:"720P",format:"MP4",count:"1",seconds:"5 秒"}
};
const providerAssets = {
  glm:"zhipu-color",muse:"meta-color",qwen:"qwen-color",
  "wan-image":"qwen-color","wan-video":"qwen-color",kling:"kling-color",flux:"flux"
};
const brandIcons=[
  [/bedrock converse/i,'bedrock-color'],[/bedrock|^aws$/i,'aws-color'],[/codex/i,'codex-color'],[/copilot/i,'githubcopilot'],
  [/gemini|google/i,'gemini-color'],[/openai/i,'openai'],[/anthropic|claude/i,'anthropic'],[/grok|^x\.ai/i,'grok'],
  [/modelark|火山|volcengine/i,'volcengine-color'],[/阿里|千问|万相|qwen|dashscope/i,'qwen-color'],[/z\.ai|智谱|zhipu/i,'zai'],
  [/moonshot|月之暗面|kimi/i,'moonshot'],[/minimax/i,'minimax-color'],[/deepseek|深度求索/i,'deepseek-color'],
  [/sambanova/i,'sambanova-color'],[/mistral/i,'mistral-color'],[/openrouter/i,'openrouter'],[/azure/i,'azure-color'],
  [/ernie|百度|baidu/i,'baidu-color'],[/orcarouter/i,'orcarouter'],[/meta/i,'meta-color'],[/nebius/i,'nebius'],
  [/ant ling|百灵/i,'ling-color'],[/ollama/i,'ollama'],[/vllm/i,'vllm-color'],[/sglang/i,'sglang'],
  [/lm studio/i,'lmstudio'],[/llama\.cpp/i,'llamacpp'],[/nvidia/i,'nvidia-color']
];
function providerLogo(provider){
  const asset=brandIcons.find(([pattern])=>pattern.test(provider))?.[1]||'custom';
  return '/model-icons/'+asset+(asset==='sglang'?'.png':'.svg');
}
function providerIcon(model) {
  if(managedModels||brandIcons.some(([pattern])=>pattern.test(model[2])))return '<span class="provider-icon provider-logo" aria-hidden="true"><img src="'+providerLogo(model[2])+'" alt=""></span>';
  const asset=!managedModels&&Object.hasOwn(providerAssets,model[0])?providerAssets[model[0]]:null;
  const image=asset?'<img src="model-icons/'+asset+'.svg" alt="">':safe(model[3]);
  return '<span class="provider-icon'+(asset?' provider-logo':'')+'" aria-hidden="true" style="--provider:'+model[4]+'">'+image+'</span>';
}
function currentModel(taskMode) {
  if(taskMode==="chat"&&!managedModels&&!nvidiaStatus.configured)return undefined;
  const options=taskMode==="chat"?visibleChatModels():modelCatalog[taskMode];
  return options.find(model=>model[0]===modelChoice[taskMode])||options[0];
}
function availableTool(taskMode){
  return taskMode==="chat"||Boolean(managedModels&&modelCatalog[taskMode]?.length);
}
function modelSelector(taskMode) {
  const model=currentModel(taskMode);
  if(!model)return '<button type="button" class="dock-control" disabled>未配置模型</button>';
  return '<button type="button" class="dock-control" id="modelPicker" aria-controls="dockMenu" aria-expanded="false" aria-label="选择模型，当前 '+safe(model[1])+'">'+providerIcon(model)+'<span>'+safe(model[1])+'</span>'+icon("down")+'</button>';
}
const reasoningLabels={auto:"模型默认",none:"关闭",minimal:"极低",low:"低",medium:"中",high:"高",xhigh:"超高",max:"最高"};
const reasoningByModel=new Map();
function effortLevels(model){
  return (model?.reasoningLevels||[]).filter(level=>level!=="auto"&&Object.hasOwn(reasoningLabels,level));
}
function selectedEffort(modelId){
  const value=reasoningByModel.get(modelId);
  const levels=effortLevels(managedModels?.models.find(row=>row.id===modelId));
  return levels.length>1&&levels.includes(value)?value:undefined;
}
function reasoningButton(){
  const model=activeManagedModel("chat");
  if(effortLevels(model).length<2)return "";
  const label=reasoningLabels[selectedEffort(model.id)||"auto"];
  return '<button type="button" id="reasoningPicker" class="dock-control" aria-controls="dockMenu" aria-expanded="false">'+icon("sliders")+'<span>思考强度 · '+label+'</span>'+icon("down")+'</button>';
}
function openReasoningMenu(anchor){
  const model=activeManagedModel("chat");
  const steps=effortLevels(model);
  if(steps.length<2)return;
  const levels=["auto",...steps],last=levels.length-1;
  const selected=levels.indexOf(selectedEffort(model.id)||"auto");
  const symbol=path=>'<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
  const quick=(name,title,path)=>'<button type="button" class="effort-'+name+'" title="'+title+'" aria-label="'+title+'">'+symbol(path)+'</button>';
  const dots=levels.map(()=>'<i></i>').join("");
  showDockMenu(anchor,"reasoning","思考强度",`<div class="effort-panel">
    <div class="effort-top">
      ${quick("fast","最低强度 · "+reasoningLabels[steps[0]],"M13.5 2 4 13h7l-.5 9L20 10h-7z")}
      <output for="effortRange"></output>
      ${quick("reset","恢复模型默认","M3 4v5h5M3.5 9a9 9 0 1 1 0 6")}
    </div>
    <button type="button" class="effort-model" title="切换模型 · ${safe(model.label)}"><span>${safe(model.label)}</span>${symbol("m9 6 6 6-6 6")}</button>
    <div class="effort-bottom">
      <div class="effort-track">
        <div class="effort-dots" aria-hidden="true">${dots}<b></b></div>
        <input id="effortRange" aria-label="思考强度" type="range" min="0" max="${last}" step="1" value="${selected}">
      </div>
      ${quick("peak","最高强度 · "+reasoningLabels[steps.at(-1)],"M12 12C9 8 7.8 8 6 8a4 4 0 0 0 0 8c4 0 8-8 12-8a4 4 0 0 1 0 8c-2 0-3-1-6-4Z")}
    </div>
  </div>`);
  if(dockAnchor!==anchor)return;
  const slider=dockMenu.querySelector("#effortRange");
  const panel=slider.closest(".effort-panel");
  const output=panel.querySelector("output");
  function update(){
    if(activeManagedModel("chat")?.id!==model.id)return;
    const index=Number(slider.value),key=levels[index],label=reasoningLabels[key];
    if(key==="auto")reasoningByModel.delete(model.id);else reasoningByModel.set(model.id,key);
    slider.setAttribute("aria-valuetext",label);
    slider.title=label;
    panel.style.setProperty("--effort-fill",100*index/last+"%");
    if(output.textContent&&output.textContent!==label&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
      output.getAnimations().forEach(a=>a.cancel());
      output.animate([{opacity:.45,translate:"0 2px"},{opacity:1,translate:"0 0"}],{duration:145});
    }
    output.textContent=label;
    anchor.querySelector("span").textContent="思考强度 · "+label;
  }
  slider.oninput=update;
  for(const [name,value] of [["fast",1],["reset",0],["peak",last]]){
    panel.querySelector(".effort-"+name).onclick=()=>{slider.value=value;update()};
  }
  panel.querySelector(".effort-model").onclick=()=>document.querySelector("#modelPicker")?.click();
  update();
  slider.focus({preventScroll:true});
}
function parameterTrigger(taskMode) {
  if(taskMode==="chat")return reasoningButton();
  const values=generation[taskMode];
  if(!values)return "";
  const summary=Object.keys(activeParameterOptions(taskMode)).map(key=>key==="denoising"?"重绘 "+values[key]:values[key]);
  if(activeManagedModel(taskMode)?.protocol==="dashscope-wan-i2v")summary.unshift("首帧比例");
  return '<button type="button" class="dock-control parameter-button" id="parameterPicker" aria-controls="dockMenu" aria-expanded="false">'+icon("sliders")+'<span>'+summary.join(" · ")+'</span>'+icon("down")+'</button>';
}
function modelOptions(taskMode) {
  const source=managedModels?'<p class="model-source">管理员配置的模型</p>':taskMode==="chat"?'<p class="model-source">NVIDIA NIM · 对话模型</p>':"";
  const options=taskMode==="chat"?visibleChatModels():modelCatalog[taskMode];
  const selected=currentModel(taskMode)?.[0];
  return source+'<div class="model-list">'+options.map(model=>
    '<button type="button" class="model-option" data-model="'+safe(model[0])+'" aria-pressed="'+(model[0]===selected)+'">'+providerIcon(model)+'<span><strong>'+safe(model[1])+'</strong><small>'+safe(model[2])+'</small></span>'+(model[0]===selected?'<span class="model-selected">已选</span>':'')+'</button>'
  ).join("")+'</div>';
}
function activeManagedModel(taskMode){
  return managedModels?.models.find(row=>row.id===currentModel(taskMode)?.[0]);
}
function activeParameterOptions(taskMode){
  const options=parameterOptions[taskMode];
  const model=activeManagedModel(taskMode);
  const protocol=model?.protocol;
  if(protocol==="forge-txt2img")return {...options,resolution:["分辨率","720P","1080P"],format:["格式","跟随 Forge"],
    ...(referenceImage||sourceAsset?{denoising:redrawOptions}:{})};
  if(protocol==="dashscope-wan-image"){
    const resolution=["分辨率","2K","1K"];
    if(model.supports4k&&!referenceImage&&!sourceAsset)resolution.push("4K");
    return {...options,resolution,format:["格式","PNG"]};
  }
  if(protocol==="dashscope-wan-t2v"||protocol==="dashscope-wan-i2v"){
    const video={...options,resolution:["分辨率","720P","1080P"],format:["格式","MP4"],count:["数量","1"]};
    if(protocol==="dashscope-wan-i2v")delete video.ratio;
    return video;
  }
  if(protocol==="ark-seedream")return {...options,resolution:["分辨率","1080P","2K"],format:["格式","PNG","JPG"],count:["数量","1"]};
  if(protocol==="ark-seedance")return {...options,resolution:["分辨率","720P","480P","1080P"],format:["格式","MP4"],count:["数量","1"]};
  if(protocol==="meta-muse-image")return {...options,resolution:["分辨率","自动"]};
  return options;
}
function minimumVideoDuration(taskMode){
  const protocol=activeManagedModel(taskMode)?.protocol;
  if(protocol==="ark-seedance")return 4;
  if(protocol==="dashscope-wan-t2v"||protocol==="dashscope-wan-i2v")return 2;
  return 1;
}
function normalizeGenerationOptions(taskMode){
  if(!generation[taskMode])return;
  for(const [key,[,...allowed]] of Object.entries(activeParameterOptions(taskMode))){
    if(key!=="seconds"&&!allowed.includes(generation[taskMode][key]))generation[taskMode][key]=allowed[0];
  }
  if(taskMode==="video"&&parseInt(generation.video.seconds,10)<minimumVideoDuration(taskMode))generation.video.seconds="5 秒";
}
function ratioPreview(ratio) {
  const [w,h]=ratio.split(":").map(Number);
  const scale=Math.min(32/w,24/h);
  const width=w*scale,height=h*scale;
  return '<svg class="ratio-preview" width="38" height="30" viewBox="0 0 38 30" aria-hidden="true"><rect x="'+((38-width)/2)+'" y="'+((30-height)/2)+'" width="'+width+'" height="'+height+'" rx="2.5"/></svg>';
}
function parameterFields(taskMode) {
  const values=generation[taskMode];
  const minimum=minimumVideoDuration(taskMode);
  const sections=Object.entries(activeParameterOptions(taskMode)).map(([id,[name,...options]])=>{
    const choices=options.map(value=>{
      const active=values[id]===value;
      return '<button type="button" class="parameter-option" data-param-key="'+id+'" data-param-value="'+value+'" aria-pressed="'+active+'">'+(id==="ratio"?ratioPreview(value):"")+'<span>'+safe(value)+'</span></button>';
    }).join("");
    const custom=id==="seconds"
      ? '<div class="custom-duration"><label for="customSeconds">自定义时长</label><div><input id="customSeconds" type="number" min="'+minimum+'" max="15" step="1" inputmode="numeric" placeholder="'+minimum+'–15" value="'+(options.includes(values[id])?"":parseInt(values[id],10))+'" aria-describedby="durationError"><span>秒</span></div></div><p class="duration-error" id="durationError" role="alert" hidden>请输入 '+minimum+'–15 之间的整数秒数。</p>'
      : "";
    const hint=id==="denoising"?'<p class="dialog-note">值越低，越接近参考图。</p>':"";
    return '<section class="parameter-section parameter-'+id+'"><h3 id="parameterLabel-'+id+'">'+name+'</h3><div class="parameter-choices" role="group" aria-labelledby="parameterLabel-'+id+'">'+choices+'</div>'+custom+hint+'</section>';
  }).join("");
  return '<div class="parameter-panel">'+sections+'</div><p class="dialog-note">'+(managedModels?"实际支持的参数由所选模型决定。":"演示参数，实际选项以接入的模型为准。")+'</p>';
}
function readParameterDraft(taskMode){
  const picked={...generation[taskMode]};
  dockMenu.querySelectorAll('[data-param-key][aria-pressed="true"]').forEach(button=>{
    picked[button.dataset.paramKey]=button.dataset.paramValue;
  });
  const custom=dockMenu.querySelector("#customSeconds");
  if(custom&&(custom.value!==""||custom.validity.badInput)){
    const seconds=custom.valueAsNumber;
    if(!Number.isInteger(seconds)||seconds<Number(custom.min)||seconds>15){
      dockMenu.querySelector("#durationError").hidden=false;
      custom.setAttribute("aria-invalid","true");
      custom.focus();
      return null;
    }
    picked.seconds=seconds+" 秒";
  }else if(custom&&!dockMenu.querySelector('[data-param-key="seconds"][aria-pressed="true"]')){
    dockMenu.querySelector("#durationError").hidden=false;
    custom.setAttribute("aria-invalid","true");
    custom.focus();
    return null;
  }
  return picked;
}
let presetGroup="0";
let presetSearch="";
let categorySearch="";
let presetMedia="image";
const presetMediaNames={image:"图片提示词库",video:"视频提示词库"};
const presetDetails=[
  ["16:9","2K","8 秒","电影感","叙事镜头"],
  ["4:3","2K","5 秒","商业广告","产品特写"],
  ["16:9","2K","8 秒","游戏过场","环境光"],
  ["16:9","2K","5 秒","赛璐珞","生活场景"],
  ["4:3","2K","8 秒","留白","墨色"],
  ["16:9","2K","8 秒","未来场景","光影"],
  ["4:3","2K","8 秒","空间","建筑摄影"],
  ["3:4","2K","5 秒","自然光","肖像"],
  ["1:1","1080P","5 秒","食物质感","近景"],
  ["16:9","2K","8 秒","风景","环境镜头"]
];
const videoDirections=[
  "用连贯的镜头交代场景，再缓慢推进到主体，末尾停留半秒。",
  "先交代产品轮廓，再切入材质特写，末尾让产品停在画面中心。",
  "先用广角建立空间，随后跟随主要动作，结尾揭示任务目标。",
  "用自然的角色小动作和背景位移让场景动起来，保持线条稳定。",
  "沿画面层次缓慢移动，只让水、雾或树叶轻微变化。",
  "从环境线索推进至技术装置，让灯光或装置响应形成结尾。",
  "从入口缓慢移动到主空间，保持竖直线和透视稳定。",
  "用稳定镜头捕捉一次自然的目光或姿势变化，保持人物一致。",
  "用一个近镜头记录最关键的动作，让蒸汽或油光自然延续。",
  "用缓慢横移展现远近层次，保持地平线稳定和环境运动自然。"
];

function videoPresetRatio(ratio){return ratio==="3:4"?"9:16":ratio==="4:3"?"16:9":ratio}
function presetChoices() {
  return '<div class="preset-library-tabs" role="group" aria-label="提示词库类型">'+Object.entries(presetMediaNames).map(([id,name])=>'<button type="button" data-preset-media="'+id+'" aria-pressed="'+(id===presetMedia)+'">'+icon(id)+name+'</button>').join("")+'</div>'
    + '<div class="preset-searchbar">'+icon("search")+'<input type="search" id="presetSearch" aria-label="搜索提示词库" placeholder="搜索提示词，例如：电影、产品、游戏 CG" autocomplete="off"></div>'
    + '<div class="preset-library"><aside class="preset-category-pane"><div class="category-searchbar">'+icon("search")+'<input type="search" id="categorySearch" aria-label="搜索分类" placeholder="搜索分类" autocomplete="off"></div><div id="presetCategoryTools"></div><nav class="preset-categories" aria-label="提示词分类" id="presetCategories"></nav></aside>'
    + '<div class="preset-results" id="presetResults"></div></div>';
}

function updateCategoryChoices() {
  const promptQuery=presetSearch.trim();
  const categories=document.querySelector("#presetCategories");
  const scroll=categories.scrollTop;
  const controls=document.querySelector("#presetCategoryTools");
  const rows=visibleCategories();
  const allChecked=rows.length>0&&rows.every(item=>selectedCategories.has(item.id));
  controls.innerHTML='<div class="preset-category-tools"><button type="button" id="newPresetCategory" class="utility-icon" aria-label="新建分类" data-tooltip="新建分类">'+icon("plus")+'</button><button type="button" id="batchPresetCategories" class="utility-icon" aria-label="批量操作" data-tooltip="批量操作" aria-pressed="'+categoryBatch+'">'+icon("batch")+'</button></div>'
    +(categoryBatch?'<div class="preset-batch-actions"><button type="button" id="selectAllPresetCategories" '+(!rows.length?'disabled':'')+'>'+(allChecked?"取消全选":"全选")+'</button><div class="preset-recycle-control">'
      +'<button type="button" id="recyclePresetCategories" '+(!selectedCategories.size?'disabled':'')+' aria-label="移入回收站" aria-controls="presetRecycleConfirm" aria-expanded="'+categoryConfirm+'">'+icon("bin")+' '+selectedCategories.size+'</button>'
      +'<div class="preset-recycle-reveal" id="presetRecycleConfirm" '+(categoryConfirm?'':'inert')+'><button type="button" id="confirmRecyclePresetCategories" aria-label="确认移除 '+selectedCategories.size+' 个分类">确认移除</button></div></div></div>':'');
  const matches=rows.map(({id,name,builtin})=>{
    const count=(builtin?presetGroups[Number(id)][3].length:0)+library.prompts.filter(item=>item.media===presetMedia&&item.category===id).length;
    if(categoryBatch)return '<label class="preset-category-check"><input type="checkbox" data-select-preset-category="'+id+'" '+(selectedCategories.has(id)?'checked':'')+'><span>'+safe(name)+'</span><small>'+count+'</small></label>';
    return '<button type="button" data-preset-group="'+id+'" aria-pressed="'+(!promptQuery&&id===String(presetGroup))+'"><span>'+safe(name)+'</span><span class="preset-category-count" aria-label="'+count+' 条">'+count+'</span></button>';
  });
  const inline=categoryDraft?'<input type="text" id="newCategoryName" placeholder="分类名称，回车保存" aria-label="新分类名称，按回车保存" maxlength="32">':'';
  const draft=document.querySelector("#newCategoryName")?.value??"";
  categories.innerHTML=inline+(matches.join("")||(!categoryDraft?'<p class="preset-category-empty">暂无匹配分类</p>':''));
  if(categoryDraft)document.querySelector("#newCategoryName").value=draft;
  categories.scrollTop=scroll;
}

function updatePresetChoices() {
  const query=presetSearch.trim().toLocaleLowerCase();
  const terms=query.split(/\s+/).filter(Boolean);
  const results=document.querySelector("#presetResults");
  syncPresetGroup();
  const category=availableCategories().find(item=>item.id===String(presetGroup));
  const name=category?.name??"提示词";
  const style=category?.builtin?presetGroups[Number(category.id)][2]:"";
  const rows=presetGroups.flatMap(([category,,direction,choices],group)=>{
    if(Object.hasOwn(library.trash,String(group))||(!query&&String(group)!==String(presetGroup)))return [];
    return choices.map((entry,index)=>({category,direction,entry,group,index})).filter(row=>{
      const text=[row.category,row.entry,row.direction,...presetDetails[row.group],presetMedia==="video"?videoDirections[row.group]:""].join(" ").toLocaleLowerCase();
      return terms.every(term=>text.includes(term));
    });
  });
  updateCategoryChoices();
  const cards=rows.map(({category,entry,group,index})=>{
    const delimiter=entry.indexOf("：");
    const [ratio,resolution,duration,...keywords]=presetDetails[group];
    const aspect=presetMedia==="video"?videoPresetRatio(ratio):ratio;
    const tags=[category,...keywords].map(tag=>'<span>'+safe(tag)+'</span>').join("");
    const details=presetMedia==="image"
      ? '<span title="分辨率">'+icon("pixels")+resolution+'</span>'
      : '<span title="时长">'+icon("history")+duration+'</span>';
    return '<article class="preset-option"><div class="preset-tags">'+tags+'</div><h4>'+safe(entry.slice(0,delimiter))+'</h4><p>'+safe(entry.slice(delimiter+1))+(presetMedia==="video"?"。"+safe(videoDirections[group]):"")+'</p>'
      + '<div class="preset-card-footer"><div class="preset-card-meta"><span title="比例">'+icon("ratio")+aspect+'</span>'+details+'</div><div class="preset-card-actions">'
      + ['append','use'].map(action=>'<button type="button" data-preset="'+index+'" data-preset-card-group="'+group+'" data-preset-action="'+action+'">'+(action==="append"?icon("plus")+"追加":"使用")+'</button>').join("")
      + '</div></div></article>';
  }).join("");
  const userRows=activeUserPrompts().filter(item=>item.media===presetMedia&&(
    query?terms.every(term=>[item.title,item.content,...item.tags,allCategories().find(cat=>cat.id===item.category)?.name].join(" ").toLocaleLowerCase().includes(term)):item.category===String(presetGroup)
  ));
  const userCards=userRows.map(userPromptCard).join("");
  const count=rows.length+userRows.length;
  results.innerHTML='<div class="preset-results-heading"><div><h3>'+safe(query?"搜索结果":name)+'</h3>'+(query||!style?"":'<p>'+safe(style)+'</p>')+'</div><span class="preset-count" role="status">'+count+' 条</span><button type="button" class="dock-control" id="addUserPrompt">'+icon("plus")+'新增提示词</button></div>'
    +(count?'<div class="preset-options">'+userCards+cards+'</div>':'<p class="preset-no-results">'+(query?"没有匹配的提示词。":"这个分类还没有提示词。")+'</p>');
  results.scrollTop=0;
}
const dockMenu = document.createElement("section");
dockMenu.id = "dockMenu";
dockMenu.className = "dock-menu";
dockMenu.setAttribute("aria-labelledby", "dockMenuTitle");
dockMenu.hidden = true;
document.body.append(dockMenu);
let dockAnchor = null;
let dockMotion = null;
const dockReducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const dockTimings = {
  models:{duration:205, exit:130, offset:8, scale:.965},
  parameters:{duration:245, exit:150, offset:10, scale:.974},
  presets:{duration:300, exit:170, offset:13, scale:.981},
  assets:{duration:245, exit:145, offset:10, scale:.98}
};

function animateDockMenu(opening) {
  const previous=dockMotion;
  const current=!opening&&previous ? {
    opacity:getComputedStyle(dockMenu).opacity,
    transform:getComputedStyle(dockMenu).transform
  } : {opacity:1,transform:"none"};
  previous?.cancel();
  dockMotion=null;
  if(dockReducedMotion.matches||typeof dockMenu.animate!=="function"){
    dockMenu.hidden=!opening;
    return;
  }
  const timing=dockTimings[dockMenu.dataset.kind] ?? dockTimings.models;
  const side=dockMenu.dataset.direction==="up"?1:-1;
  const folded={opacity:0,transform:"translateY("+(side*timing.offset)+"px) scale("+timing.scale+")"};
  const frames=opening?[folded,{opacity:1,transform:"none"}]:[current,folded];
  const animation=dockMenu.animate(frames,{
    duration:opening?timing.duration:timing.exit,
    easing:opening?"cubic-bezier(.18,.8,.24,1)":"cubic-bezier(.48,0,.85,1)",
    fill:"both"
  });
  dockMotion=animation;
  animation.finished.then(()=>{
    if(dockMotion!==animation)return;
    dockMotion=null;
    if(!opening)dockMenu.hidden=true;
    animation.cancel();
  }).catch(()=>{});
}

function positionDockMenu() {
  if (!dockAnchor?.isConnected) return;
  const preset=dockMenu.dataset.kind === "presets";
  const assetPicker=dockMenu.dataset.kind === "assets";
  const fullWidth=preset||assetPicker;
  const rect=(fullWidth?dockAnchor.closest(".composer"):dockAnchor).getBoundingClientRect();
  const margin=12, gap=8;
  const preferred=dockMenu.dataset.kind==="parameters"?392:dockMenu.dataset.kind==="reasoning"?256:300;
  const width=fullWidth?rect.width:Math.min(preferred,innerWidth-margin*2);
  const start=dockMenu.dataset.kind==="reasoning"?rect.left+(rect.width-width)/2:rect.left;
  const left=fullWidth?rect.left:Math.min(Math.max(start,margin),innerWidth-width-margin);
  const above = rect.top - gap - margin;
  const below = innerHeight - rect.bottom - gap - margin;
  const opensUp = assetPicker || above >= 210 || above >= below;
  dockMenu.style.width = width + "px";
  dockMenu.style.left = left + "px";
  dockMenu.style.maxHeight = Math.min(preset?545:assetPicker?408:440, Math.max(0, opensUp ? above : below)) + "px";
  dockMenu.style.top = opensUp ? "auto" : rect.bottom + gap + "px";
  dockMenu.style.bottom = opensUp ? innerHeight - rect.top + gap + "px" : "auto";
  dockMenu.dataset.direction = opensUp ? "up" : "down";
  const anchorRect=dockAnchor.getBoundingClientRect();
  const origin=Math.max(12,Math.min(width-12,anchorRect.left+anchorRect.width/2-left));
  dockMenu.style.transformOrigin=origin+"px "+(opensUp?"bottom":"top");
}

function closeDockMenu(restoreFocus = false) {
  if (!dockAnchor) return;
  const anchor = dockAnchor;
  dockAnchor = null;
  anchor.setAttribute("aria-expanded", "false");
  if (restoreFocus && anchor.isConnected) anchor.focus({preventScroll:true});
  dockMenu.inert=true;
  animateDockMenu(false);
}

function showDockMenu(anchor, kind, title, body, footer="") {
  if (dockAnchor === anchor) { closeDockMenu(true); return; }
  closeDockMenu();
  dockAnchor = anchor;
  dockMenu.dataset.kind = kind;
  dockMenu.innerHTML = '<div class="dock-menu-heading"><h2 id="dockMenuTitle">'+title+'</h2><button type="button" class="dock-menu-close" aria-label="收起">×</button></div><div id="dockMenuBody">'+body+'</div>'+footer;
  positionDockMenu();
  dockMenu.hidden = false;
  dockMenu.inert=false;
  anchor.setAttribute("aria-expanded","true");
  animateDockMenu(true);
  if(kind==="presets"){
    presetSearch="";
    categorySearch="";
    categoryDraft=false;categoryBatch=false;categoryConfirm=false;selectedCategories.clear();
    updatePresetChoices();
    if(matchMedia("(pointer:fine)").matches)dockMenu.querySelector("#presetSearch").focus({preventScroll:true});
  }else if(kind==="assets"){
    if(matchMedia("(pointer:fine)").matches)dockMenu.querySelector("#composerAssetSearch").focus({preventScroll:true});
    else dockMenu.querySelector(".dock-menu-close").focus({preventScroll:true});
  }else{
    (dockMenu.querySelector('[aria-pressed="true"]') || dockMenu.querySelector("select, button"))?.focus({preventScroll:true});
  }
}

dockMenu.addEventListener("input",event=>{
  if(event.target.id==="presetSearch"){
    presetSearch=event.target.value;
    updatePresetChoices();
  }
  if(event.target.id==="customSeconds"){
    const custom=event.target;
    const hasValue=custom.value!==""||custom.validity.badInput;
    custom.removeAttribute("aria-invalid");
    dockMenu.querySelector("#durationError").hidden=true;
    dockMenu.querySelectorAll('[data-param-key="seconds"]').forEach(button=>
      button.setAttribute("aria-pressed",String(!hasValue&&button.dataset.paramValue===generation.video.seconds))
    );
  }
  if(event.target.id==="categorySearch"){
    categorySearch=event.target.value;
    categoryConfirm=false;
    updateCategoryChoices();
  }
});
window.addEventListener("resize", positionDockMenu);
window.addEventListener("scroll", positionDockMenu, {passive:true});
document.addEventListener("click", event => {
  if (dockAnchor && !event.composedPath().includes(dockMenu) && !event.composedPath().includes(dockAnchor)) closeDockMenu();
}, true);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && dockAnchor) {
    event.preventDefault();
    closeDockMenu(true);
  }
});
