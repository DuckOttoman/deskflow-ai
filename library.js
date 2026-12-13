const libraryKey="deskflow-prompt-library-v1";
const workspaceStorage=window.desktopWindow?.storage||localStorage;
const library=(()=>{
  try{return JSON.parse(workspaceStorage.getItem(libraryKey))||{categories:[],prompts:[],trash:{}}}
  catch{return {categories:[],prompts:[],trash:{}}}
})();
let categoryDraft=false,categoryBatch=false,categoryConfirm=false;
const selectedCategories=new Set();
function saveLibrary(){try{workspaceStorage.setItem(libraryKey,JSON.stringify(library));return true}catch{notify("无法保存提示词库，请检查本地存储");return false}}
function allCategories(){return [...presetGroups.map(([name],index)=>({id:String(index),name,builtin:true})),...library.categories]}
function availableCategories(){return allCategories().filter(item=>!Object.hasOwn(library.trash,item.id))}
function visibleCategories(){const term=categorySearch.trim().toLocaleLowerCase();return availableCategories().filter(item=>item.name.toLocaleLowerCase().includes(term))}
function activeUserPrompts(){return library.prompts.filter(prompt=>inSpace(prompt)&&!prompt.trashedAt&&availableCategories().some(category=>category.id===prompt.category))}
function syncPresetGroup(){
  if(!availableCategories().some(category=>category.id===String(presetGroup)))presetGroup=availableCategories()[0]?.id??null;
}
function createCategory(input){
  const name=input.value.trim();
  if(!name){input.setCustomValidity("请输入分类名称");input.reportValidity();return}
  if(allCategories().some(item=>item.name.toLocaleLowerCase()===name.toLocaleLowerCase())){input.setCustomValidity("已有同名分类，可在设置中查看回收站");input.reportValidity();return}
  const row={id:"c-"+(crypto.randomUUID?.()||Date.now()),name};
  library.categories.push(row);
  if(!saveLibrary()){library.categories.pop();return}
  categoryDraft=false;
  categorySearch="";
  presetSearch="";
  $("#categorySearch").value="";
  $("#presetSearch").value="";
  presetGroup=row.id;
  updatePresetChoices();
  dockMenu.querySelector('[data-preset-group="'+row.id+'"]')?.focus({preventScroll:true});
}
function recycleSelectedCategories(){
  const ids=[...selectedCategories].filter(id=>availableCategories().some(category=>category.id===id));
  if(!ids.length)return;
  for(const id of ids)library.trash[id]=Date.now();
  if(!saveLibrary()){for(const id of ids)delete library.trash[id];return}
  selectedCategories.clear();
  categoryBatch=false;
  categoryConfirm=false;
  syncPresetGroup();updatePresetChoices();
  notify("已将 "+ids.length+" 个分类移入回收站");
}
function promptSelect(id,label,options,selected){
  return '<label for="'+id+'">'+label+'<select id="'+id+'">'+options.map(([value,name])=>'<option value="'+safe(value)+'"'+(value===selected?' selected':'')+'>'+safe(name)+'</option>').join("")+'</select></label>';
}
function showPromptEditor(){
  const categories=availableCategories();
  if(!categories.length){notify("请先新建或恢复一个分类");return}
  const media=presetMedia;
  const settings=parameterOptions[media];
  const ratio=promptSelect("userPromptRatio","推荐比例",settings.ratio.slice(1).map(value=>[value,value]),generation[media].ratio);
  const recommend=media==="image"
    ?promptSelect("userPromptResolution","推荐分辨率",settings.resolution.slice(1).map(value=>[value,value]),generation.image.resolution)
    :'<label for="userPromptDuration">推荐时长（秒）<input id="userPromptDuration" type="number" min="1" max="15" step="1" required value="'+parseInt(generation.video.seconds,10)+'"></label>';
  closeDockMenu();
  openDialog("新增"+(media==="image"?"图片":"视频")+"提示词",
    '<div class="prompt-edit"><label for="userPromptTitle">标题<input id="userPromptTitle" required maxlength="80" placeholder="给这条提示词起个名字"></label>'
    +'<label for="userPromptContent">提示词内容<textarea id="userPromptContent" required maxlength="5000" rows="5" placeholder="输入完整提示词"></textarea></label>'
    +'<label for="userPromptTags">标签<input id="userPromptTags" maxlength="66" placeholder="最多 3 个，用逗号分隔"></label>'
    +'<div class="prompt-edit-params">'+promptSelect("userPromptCategory","分类",categories.map(item=>[item.id,item.name]),String(presetGroup))+ratio+recommend+'</div><p id="promptEditError" class="duration-error" role="alert" hidden></p></div>',
    '<button type="button" id="cancelUserPrompt">取消</button><button type="submit" class="primary" value="save-user-prompt" data-prompt-media="'+media+'">保存</button>');
  $("#userPromptTitle").focus();
}
function saveUserPrompt(event){
  event.preventDefault();
  const media=event.submitter.dataset.promptMedia;
  const title=$("#userPromptTitle").value.trim(),content=$("#userPromptContent").value.trim();
  const tags=[...new Set($("#userPromptTags").value.split(/[,，、\n]+/).map(tag=>tag.trim()).filter(Boolean))];
  const category=$("#userPromptCategory").value;
  const error=$("#promptEditError");
  if(!title||!content||tags.length>3||!availableCategories().some(item=>item.id===category)){
    error.textContent="请输入标题和提示词内容，选择有效分类，并保留最多 3 个标签。";
    error.hidden=false;
    return;
  }
  const duration=media==="video"?$("#userPromptDuration").valueAsNumber:null;
  if(media==="video"&&(!Number.isInteger(duration)||duration<1||duration>15)){
    error.textContent="推荐时长须为 1–15 秒的整数。";
    error.hidden=false;
    return;
  }
  const prompt={project:state.project,id:"p-"+(crypto.randomUUID?.()||Date.now()),media,title,content,tags,category,ratio:$("#userPromptRatio").value,
    resolution:media==="image"?$("#userPromptResolution").value:null,duration,created:Date.now()};
  library.prompts.push(prompt);
  if(!saveLibrary()){library.prompts.pop();return}
  presetGroup=category;
  $("#dialog").close();
  if(page==="assets")renderAssetGrid();
  notify("提示词已保存到提示词库和资产");
}
function useUserPrompt(prompt,append){
  if(!append&&page==="assets"){page="home";$("#dialog").close()}
  draft=append&&draft.trim()?draft+"\n\n"+prompt.content:prompt.content;
  if(!append&&availableTool(prompt.media)){
    mode=prompt.media;
    generation[mode].ratio=prompt.ratio;
    if(mode==="image")generation.image.resolution=prompt.resolution;
    else generation.video.seconds=prompt.duration+" 秒";
  }
  beforePolish=null;closeDockMenu();refreshComposer();
}
function settingsPage(){
  const rows=allCategories().filter(item=>Object.hasOwn(library.trash,item.id)).sort((a,b)=>library.trash[b.id]-library.trash[a.id]);
  const cards=rows.map(item=>{
    const count=library.prompts.filter(prompt=>prompt.category===item.id).length;
    return '<div class="trash-category">'+icon("bin")+'<div><strong>'+safe(item.name)+'</strong><small>'+count+' 条自建提示词</small></div><button type="button" class="dock-control" data-restore-category="'+item.id+'">恢复</button></div>';
  }).join("");
  return '<section class="settings-directory-group">'+settingsGroupHeading("已移除分类","book")+
    '<div class="settings-trash-list">'+(cards||'<p class="settings-empty-row">暂无已移除的分类。</p>')+'</div></section>';
}
document.addEventListener("input",event=>{if(event.target.id==="newCategoryName")event.target.setCustomValidity("")});
document.addEventListener("keydown",event=>{
  if(event.key==="Escape"&&categoryConfirm&&!dockMenu.hidden){
    event.preventDefault();event.stopImmediatePropagation();categoryConfirm=false;updateCategoryChoices();
    $("#recyclePresetCategories")?.focus({preventScroll:true});return;
  }
  if(event.target.id!=="newCategoryName"||event.isComposing)return;
  if(event.key==="Enter"){event.preventDefault();createCategory(event.target)}
  if(event.key==="Escape"){event.preventDefault();event.stopPropagation();categoryDraft=false;updateCategoryChoices();$("#newPresetCategory")?.focus()}
},true);
document.addEventListener("change",event=>{
  const id=event.target.dataset.selectPresetCategory;
  if(id!==undefined){
    categoryConfirm=false;
    if(event.target.checked)selectedCategories.add(id);else selectedCategories.delete(id);
    updateCategoryChoices();
    dockMenu.querySelector('[data-select-preset-category="'+id+'"]')?.focus({preventScroll:true});
  }
});
document.addEventListener("click",event=>{
  const button=event.target.closest("button");
  if(!button)return;
  if(button.id==="newPresetCategory"){
    categoryBatch=false;categoryConfirm=false;selectedCategories.clear();categoryDraft=true;updateCategoryChoices();$("#newCategoryName").focus();
  }
  if(button.id==="batchPresetCategories"){
    categoryDraft=false;categoryConfirm=false;categoryBatch=!categoryBatch;selectedCategories.clear();updateCategoryChoices();
  }
  if(button.id==="selectAllPresetCategories"){
    categoryConfirm=false;
    const rows=visibleCategories();
    const clear=rows.every(item=>selectedCategories.has(item.id));
    rows.forEach(item=>clear?selectedCategories.delete(item.id):selectedCategories.add(item.id));
    updateCategoryChoices();$("#selectAllPresetCategories")?.focus();
  }
  if(button.id==="recyclePresetCategories"&&selectedCategories.size){
    categoryConfirm=!categoryConfirm;
    button.setAttribute("aria-expanded",String(categoryConfirm));
    $("#presetRecycleConfirm").inert=!categoryConfirm;
  }
  if(button.id==="confirmRecyclePresetCategories"&&categoryConfirm)recycleSelectedCategories();
  if(button.id==="addUserPrompt")showPromptEditor();
  if(button.id==="cancelUserPrompt")$("#dialog").close();
  if(button.dataset.userPrompt){
    const row=activeUserPrompts().find(item=>item.id===button.dataset.userPrompt);
    if(row)useUserPrompt(row,button.dataset.userPromptAction==="append");
  }
  if(button.dataset.restoreCategory){
    const id=button.dataset.restoreCategory;
    if(!Object.hasOwn(library.trash,id))return;
    const removed=library.trash[id];delete library.trash[id];
    if(!saveLibrary()){library.trash[id]=removed;return}
    render();notify("分类已恢复");
  }
});
function userPromptCard(prompt){
  const tags=(prompt.tags.length?prompt.tags:["自建"]).map(tag=>'<span>'+safe(tag)+'</span>').join("");
  const detail=prompt.media==="image"?icon("pixels")+safe(prompt.resolution):icon("history")+prompt.duration+" 秒";
  const actions=['append','use'].map(action=>'<button type="button" data-user-prompt="'+prompt.id+'" data-user-prompt-action="'+action+'">'+(action==="append"?icon("plus")+"追加":"使用")+'</button>').join("");
  return '<article class="preset-option"><div class="preset-tags">'+tags+'</div><h4>'+safe(prompt.title)+'</h4><p>'+safe(prompt.content)+'</p><div class="preset-card-footer"><div class="preset-card-meta"><span>'+icon("ratio")+safe(prompt.ratio)+'</span><span>'+detail+'</span></div><div class="preset-card-actions">'+actions+'</div></div></article>';
}
function showUserPromptAsset(prompt,actions=""){
  const category=allCategories().find(item=>item.id===prompt.category);
  const meta=[prompt.media==="image"?"图片提示词":"视频提示词",category?.name,prompt.ratio,prompt.resolution||prompt.duration+" 秒"].filter(Boolean);
  openDialog(prompt.title,'<p>'+safe(meta.join(" · "))+'</p><pre>'+safe(prompt.content)+'</pre>',
    '<button type="button" class="primary" data-user-prompt="'+prompt.id+'" data-user-prompt-action="use">用到创作</button>'+actions);
}
