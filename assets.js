const assetRetentionMs = 14 * 24 * 60 * 60 * 1000;
const browserAssets = (() => {
  let connection;
  function open() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = indexedDB.open("deskflow-assets", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("media", {keyPath:"id"});
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("资产存储正在被另一个页面使用"));
      });
    }
    return connection;
  }
  async function run(mode, action, result=request=>request.result) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("media", mode);
      const request = action(transaction.objectStore("media"));
      transaction.oncomplete = () => resolve(result(request));
      transaction.onerror = transaction.onabort = () => reject(transaction.error || request.error);
    });
  }
  return {
    removeMigrated:id=>run("readwrite",store=>store.delete(id)),
    pruneAndList(now){
      const rows=[];
      return run("readwrite",store=>{
        const request=store.openCursor();
        request.onsuccess=()=>{
          const cursor=request.result;
          if(!cursor)return;
          const row=cursor.value;
          if(row.trashedAt&&row.trashedAt+assetRetentionMs<=now){
            if(row.generated){
              const expired={id:row.id,expired:true};
              cursor.update(expired);
              rows.push(expired);
            }else cursor.delete();
          }else rows.push(row);
          cursor.continue();
        };
        return request;
      },()=>rows);
    },
    put: row => run("readwrite", store=>store.put(row)),
    move(id,trash,fallback,metadata){
      let changed=false;
      return run("readwrite",store=>{
        const request=store.get(id);
        request.onsuccess=()=>{
          const row=request.result||fallback;
          if(!row||row.expired||Boolean(row.trashedAt)===trash)return;
          const now=Date.now();
          if(!trash&&row.trashedAt+assetRetentionMs<=now)return;
          if(trash)Object.assign(row,metadata,{trashedAt:now});
          else delete row.trashedAt;
          store.put(row);
          changed=true;
        };
        return request;
      },()=>changed);
    }
  };
})();
function desktopAssets(media){
  async function put(row,type="put"){
    const {file,url,...record}=row;
    if(file){
      record.fileType=file.type;
      record.fileName=file.name;
      record.lastModified=file.lastModified;
      record.bytes=await file.arrayBuffer();
    }
    return media({type,row:record});
  }
  let migrated=false;
  return {
    put,
    move:(id,trash,fallback,metadata)=>media({type:"move",id,trash,fallback,metadata}),
    async pruneAndList(now){
      if(!migrated){
        for(const row of await browserAssets.pruneAndList(now)){
          if(await put(row,"import"))await browserAssets.removeMigrated(row.id);
          else notify("检测到同名标识，原素材已保留在旧存储中");
        }
        migrated=true;
      }
      const files=new Map(localAssets.map(item=>[item.id,item.file]));
      const rows=await media({type:"list"});
      const result=[];
      for(const {fileName,fileType,lastModified,...row} of rows){
        if(fileType!==undefined){
          row.file=files.get(row.id)||new File([await media({type:"read",id:row.id})],fileName,{type:fileType,lastModified});
        }
        result.push(row);
      }
      return result;
    }
  };
}
const assetStore=window.desktopWindow?.media?desktopAssets(window.desktopWindow.media):browserAssets;
const mediaAssetTypes = {
  image:["image/png","image/jpeg","image/webp"],
  video:["video/mp4","video/webm"],
};
const assetInputAccept="image/png,image/jpeg,image/webp,video/mp4,video/webm,.txt,.md,.csv";
const assetKindLabels={image:"图片",video:"视频",text:"文本"};
const assetKindIcons={image:"image",video:"video",text:"doc"};
function assetFileKind(file){
  if(!file?.size)return null;
  if(/\.(txt|md|csv)$/i.test(file.name))return file.size<=100000?"text":null;
  if(file.size>25*1024*1024)return null;
  return Object.keys(mediaAssetTypes).find(kind=>mediaAssetTypes[kind].includes(file.type))||null;
}
function assetThumbnail(asset){
  return asset.kind==="image"&&asset.url?'<img loading="lazy" src="'+safe(asset.url)+'" alt="">':icon(assetKindIcons[asset.kind]);
}
const exampleAsset = {id:"valley",name:"云谷观测站",kind:"image",url:"valley.webp",example:true};
const assetFilters = [["all","全部"],["image","图片"],["video","视频"],["text","文本"],["job","生成记录"],["prompt","提示词"]];
let localAssets=[], assetFilter="all", assetQuery="", assetLoad="读取本地资产…";
const generatedMedia=new Map();
let recycledMedia=[],removedGenerated=new Map(),assetCleanupTimer,assetRefresh=Promise.resolve();

function generatedAssetRemoval(id){
  return removedGenerated.get(id);
}

function renderAssetTrash(){
  const target=$("#assetTrash");
  if(target)target.innerHTML=assetTrashContents();
}

function assetTrashContents(){
  const rows=[...recycledMedia,...library.prompts.filter(prompt=>prompt.trashedAt).map(prompt=>({
    id:prompt.id,name:prompt.title,kind:"prompt",trashedAt:prompt.trashedAt,
  }))].sort((a,b)=>b.trashedAt-a.trashedAt);
  return rows.map(row=>{
    const expires=new Date(row.trashedAt+assetRetentionMs);
    const type=row.kind==="prompt"?"提示词":assetKindLabels[row.kind]||"素材";
    return '<div class="trash-category">'+icon("bin")+'<div><strong>'+safe(row.name)+'</strong><small>'+type+
      ' · '+safe(expires.toLocaleString("zh-CN"))+' 到期</small></div><button type="button" class="dock-control" data-restore-asset="'+safe(row.id)+'">恢复</button></div>';
  }).join("")||'<p class="settings-empty-row">暂无已移除的资产。</p>';
}

function assetTrashSection(){
  return '<section class="settings-directory-group">'+settingsGroupHeading("已移除资产","assets","保留 14 天，到期后自动清理。")+
    '<div class="settings-trash-list" id="assetTrash">'+assetTrashContents()+'</div></section>';
}

function scheduleAssetCleanup(){
  clearTimeout(assetCleanupTimer);
  const expiry=Math.min(...recycledMedia.map(row=>row.trashedAt+assetRetentionMs),
    ...library.prompts.filter(row=>row.trashedAt).map(row=>row.trashedAt+assetRetentionMs));
  if(Number.isFinite(expiry)){
    const delay=expiry-Date.now();
    assetCleanupTimer=setTimeout(()=>void loadAssets(),delay>0?delay:60000);
  }
}

function clearExpiredPrompts(now){
  const previous=library.prompts;
  const remaining=previous.filter(prompt=>!prompt.trashedAt||prompt.trashedAt+assetRetentionMs>now);
  if(remaining.length===previous.length)return;
  library.prompts=remaining;
  if(!saveLibrary())library.prompts=previous;
}

function setPromptTrash(id,trash){
  const prompt=library.prompts.find(row=>row.id===id);
  if(!prompt||Boolean(prompt.trashedAt)===trash)return false;
  const previous=prompt.trashedAt;
  const now=Date.now();
  if(!trash&&previous+assetRetentionMs<=now)return false;
  if(trash)prompt.trashedAt=now;
  else delete prompt.trashedAt;
  if(saveLibrary())return true;
  if(previous)prompt.trashedAt=previous;
  else delete prompt.trashedAt;
  return false;
}

function assetTrashAction(id){
  return '<button type="button" class="asset-detail-action" data-delete-asset="'+safe(id)+'">移入回收站</button>';
}

function activeAssets(){
  const jobs=lists().filter(job=>["image","video"].includes(job.mode)&&["演示完成","已生成"].includes(job.status)&&!generatedAssetRemoval(job.id)).map(job=>({
    id:job.id,name:job.title,kind:job.mode,job:true,generated:job.status==="已生成"
  }));
  const prompts=activeUserPrompts().map(prompt=>({id:prompt.id,name:prompt.title,kind:"prompt",prompt}));
  return [exampleAsset,...localAssets.filter(inSpace),...prompts,...jobs];
}
function formatAssetSize(bytes){
  return bytes>=1024*1024?(bytes/(1024*1024)).toFixed(1)+" MB":Math.max(1,Math.round(bytes/1024))+" KB";
}
function assetCardMarkup(asset){
  let cover;
  if(asset.prompt){
    cover='<div class="asset-cover asset-sheet">'+icon("book")+'<p>'+safe(asset.prompt.content)+'</p></div>';
  }else if(asset.job){
    cover='<div class="asset-cover asset-record">'+icon(asset.kind)+'<span>'+(asset.generated?"生成结果":"任务记录")+'</span></div>';
  }else if(asset.kind==="image"){
    cover='<img class="asset-cover" loading="lazy" src="'+safe(asset.url)+'" alt="">';
  }else if(asset.kind==="video"&&asset.url){
    cover='<div class="asset-cover asset-record"><video preload="metadata" muted playsinline src="'+safe(asset.url)+'"></video></div>';
  }else{
    cover='<div class="asset-cover asset-record">'+assetThumbnail(asset)+'<span>'+assetKindLabels[asset.kind]+'</span></div>';
  }
  const meta=asset.prompt?"自建提示词":asset.example?"示例素材":asset.job?(asset.generated?"模型生成":"前端演示 · 无媒体文件"):formatAssetSize(asset.file.size)+" · 本地文件";
  return '<button type="button" class="managed-asset" data-asset-id="'+safe(asset.id)+'">'+cover+'<span class="asset-caption"><strong>'+safe(asset.example?uiLocale.t(asset.name):asset.name)+'</strong><small>'+meta+'</small></span></button>';
}
function recentAssetItems(){
  const recent=localAssets.filter(inSpace).sort((a,b)=>b.created-a.created).slice(0,3);
  if(!recent.length)return '<p class="recent-empty empty">'+icon("assets")+'<span>'+(assetLoad||"暂无导入素材")+'</span></p>';
  return recent.map(asset=>{
    const thumbnail=assetThumbnail(asset);
    return '<button type="button" class="recent-asset" data-asset-id="'+safe(asset.id)+'">'+
      '<span class="recent-asset-thumb">'+thumbnail+'</span><span class="recent-task-copy"><strong title="'+safe(asset.name)+'">'+
      safe(asset.name)+'</strong><small>'+assetKindLabels[asset.kind]+' · '+formatAssetSize(asset.file.size)+'</small></span>'+icon("right")+'</button>';
  }).join("");
}
function renderAssetGrid(){
  if(dockMenu.dataset.kind==="assets"&&!dockMenu.hidden)renderComposerAssetChoices();
  const recent=$("#recentAssets");
  if(recent)recent.innerHTML=recentAssetItems();
  const grid=$("#assetGrid");
  if(!grid)return;
  const query=assetQuery.trim().toLocaleLowerCase();
  const cards=activeAssets().filter(asset=>{
    const inFilter=assetFilter==="all"||(assetFilter==="job"?asset.job:asset.kind===assetFilter);
    return inFilter&&asset.name.toLocaleLowerCase().includes(query);
  });
  grid.innerHTML=cards.length?cards.map(assetCardMarkup).join(""):'<p class="asset-empty">没有匹配的资产。</p>';
  const status=$("#assetStatus");
  if(status)status.textContent=assetLoad||cards.length+" 项";
}
function assetPage(){
  return '<section class="asset-page"><div class="asset-heading"><div><h1 class="page-title">资产</h1><p>管理本地素材、自建提示词和生成记录。</p></div><button type="button" class="primary" id="importAssets">'+icon("plus")+'导入资产</button><input type="file" id="assetFiles" accept="'+assetInputAccept+'" multiple hidden></div>'+(window.desktopWindow?.folders?'<details class="asset-folders"><summary>常用文件夹</summary><deskflow-folders></deskflow-folders></details>':'')+'<div class="asset-toolbar"><div class="asset-filters" role="group" aria-label="资产类型">'+assetFilters.map(([id,name])=>'<button type="button" data-asset-filter="'+id+'" aria-pressed="'+(id===assetFilter)+'">'+name+'</button>').join("")+'</div><input type="search" id="assetSearch" aria-label="搜索资产" placeholder="搜索资产" value="'+safe(assetQuery)+'"></div><p id="assetStatus" class="asset-status" role="status"></p><div id="assetGrid" class="asset-grid"></div></section>';
}
function showAsset(id){
  const asset=activeAssets().find(item=>item.id===id);
  if(!asset)return;
  if(asset.prompt){showUserPromptAsset(asset.prompt,assetTrashAction(id));return}
  if(asset.job){jobDetail(id,assetTrashAction(id));return}
  const preview=asset.kind==="image"
    ?'<img class="preview-image" src="'+safe(asset.url)+'" alt="'+safe(asset.name)+'">'
    :asset.kind==="video"?'<video class="asset-video" controls playsinline preload="metadata" src="'+safe(asset.url)+'"></video>'
    :'<pre id="assetTextPreview" role="status">正在读取文本…</pre>';
  const actions=(asset.example?"":'<button type="button" class="asset-detail-action" data-rename-asset="'+safe(id)+'">重命名</button>'+assetTrashAction(id))+
    (asset.kind==="image"&&availableTool("image")?'<button type="button" class="primary" data-use-asset="'+safe(id)+'">用作参考图</button>':close);
  openDialog(asset.name,preview,actions);
  if(asset.kind==="text"){
    const target=$("#assetTextPreview");
    asset.file.text().then(value=>{target.textContent=value||"空文本。"},()=>{
      target.textContent="无法读取文本。";
    });
  }
}
function loadAssets(){
  assetRefresh=assetRefresh.then(refreshAssetInventory);
  return assetRefresh;
}
async function refreshAssetInventory(){
  const now=Date.now();
  clearExpiredPrompts(now);
  try{
    const rows=await assetStore.pruneAndList(now);
    const previousLocal=new Map(localAssets.map(item=>[item.id,item]));
    const previousRemoved=removedGenerated;
    const previousVisible=new Set(generatedMedia.keys());
    localAssets=[];recycledMedia=[];removedGenerated=new Map();
    for(const row of rows){
      if(row.expired||row.trashedAt){
        if(row.expired||row.generated){
          generatedMedia.delete(row.id);
          removedGenerated.set(row.id,row.expired?"expired":"trashed");
        }
        if(row.trashedAt)recycledMedia.push({id:row.id,name:row.name,kind:row.kind,trashedAt:row.trashedAt});
      }else if(row.outputs)generatedMedia.set(row.id,row.outputs);
      else if(row.file){
        const previous=previousLocal.get(row.id);
        const url=previous?.url||URL.createObjectURL(row.file);
        previousLocal.delete(row.id);
        localAssets.push({...row,url});
      }
    }
    for(const item of previousLocal.values())URL.revokeObjectURL(item.url);
    localAssets.sort((a,b)=>b.created-a.created);
    const current=currentConversation();
    if(current){
      state.jobs.filter(job=>job.conversation===current.id&&(
        previousVisible.has(job.id)!==generatedMedia.has(job.id)||
        previousRemoved.get(job.id)!==removedGenerated.get(job.id)
      )).forEach(refreshGenerationAnswer);
    }
    assetLoad="";
  }catch{assetLoad="无法读取本地资产库，请检查存储空间";}
  renderAssetGrid();
  renderAssetTrash();
  scheduleAssetCleanup();
}
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible")void loadAssets();
});
async function importAssets(files,project=state.project){
  let accepted=0, skipped=0;
  for(const file of files){
    const kind=assetFileKind(file);
    if(!kind){skipped++;continue}
    const row={id:crypto.randomUUID?.()||Date.now()+"-"+accepted,name:file.name,kind,file,project,created:Date.now()};
    try{
      await assetStore.put(row);
      localAssets.unshift({...row,url:URL.createObjectURL(file)});
      accepted++;
    }catch{
      notify("无法保存资产，请检查本地存储空间");
      break;
    }
  }
  if(accepted){assetFilter="all";assetQuery="";if(page==="assets")render();notify("已导入 "+accepted+" 项"+(skipped?"，跳过 "+skipped+" 项不受支持的文件":""))}
  else if(skipped)notify("请选择 25 MB 以内的图片或视频，或 100 KB 以内的 TXT、MD、CSV 文件");
}

const composerAssetFilters=[["all","全部"],["image","图片"],["video","视频"],["text","文本"]];
let composerAssetFilter="all",composerAssetQuery="";

function composerAssetEntries(){
  return activeAssets().flatMap(asset=>{
    if(asset.prompt)return [{...asset,kind:"text"}];
    if(!asset.job)return [asset];
    return (generatedMedia.get(asset.id)||[]).map((url,index,outputs)=>({
      id:asset.id+"-"+index,kind:asset.kind,url,name:asset.name+(outputs.length>1?" · "+(index+1):""),
    }));
  });
}

function openComposerAssets(anchor){
  composerAssetFilter=anchor.id==="addAttachment"?"all":"image";
  composerAssetQuery="";
  showDockMenu(anchor,"assets","选择素材",
    '<label class="composer-asset-search">'+icon("search")+'<input id="composerAssetSearch" type="search" aria-label="搜索资产" placeholder="搜索资产名称"></label>'+
    '<div class="composer-asset-body"><div class="composer-asset-upload"><button type="button" id="uploadComposerAsset">'+icon("plus")+
    '<strong>上传素材</strong><span>仅用于当前任务</span></button><input type="file" id="composerAssetUpload" accept="'+assetInputAccept+'" hidden></div>'+
    '<section class="composer-asset-library" aria-label="资产选择"><div class="composer-asset-filters" role="group" aria-label="素材类型">'+
    composerAssetFilters.map(([id,label])=>'<button type="button" data-composer-asset-filter="'+id+'" aria-pressed="'+(id===composerAssetFilter)+'">'+label+'</button>').join("")+
    '</div><div id="composerAssetChoices" class="composer-asset-choices"></div></section></div>');
  renderComposerAssetChoices();
}

function renderComposerAssetChoices(){
  const choices=$("#composerAssetChoices");
  if(!choices)return;
  const term=composerAssetQuery.trim().toLocaleLowerCase();
  const entries=composerAssetEntries().filter(asset=>(composerAssetFilter==="all"||asset.kind===composerAssetFilter)&&
    asset.name.toLocaleLowerCase().includes(term));
  choices.innerHTML=entries.length?entries.map(asset=>
    '<button type="button" class="composer-asset-choice" data-composer-asset-id="'+safe(asset.id)+'" title="'+safe(asset.name)+'">'+
    '<span class="composer-asset-thumb">'+assetThumbnail(asset)+'</span><span class="composer-asset-name"><strong>'+safe(asset.name)+
    '</strong><small>'+assetKindLabels[asset.kind]+'</small></span></button>'
  ).join(""):'<p class="empty composer-asset-empty">'+(term?"没有匹配的资产":"暂无可选素材")+'</p>';
}

function selectComposerAsset(asset){
  if(asset.kind==="text"){
    file=asset.file||new File([asset.prompt.content],asset.name+".txt",{type:"text/plain"});
  }else{
    if(asset.file&&asset.kind==="image"&&asset.file.size>12*1024*1024){notify("参考图不能超过 12 MB");return}
    clearReference();
    if(asset.kind==="video"){
      referenceVideo={name:asset.name,file:asset.file,url:asset.url};
      if(availableTool("video"))mode="video";
    }else{
      if(asset.example)sourceAsset=true;
      else referenceImage={name:asset.name,url:asset.file?URL.createObjectURL(asset.file):asset.url,file:asset.file};
      if(mode==="chat"&&availableTool("image"))mode="image";
    }
  }
  refreshComposer();
}

document.addEventListener("input",event=>{
  if(event.target.id==="composerAssetSearch"){
    composerAssetQuery=event.target.value;
    renderComposerAssetChoices();
    return;
  }
  if(event.target.id!=="assetSearch")return;
  assetQuery=event.target.value;
  renderAssetGrid();
});
document.addEventListener("change",event=>{
  if(event.target.id==="assetFiles")importAssets(Array.from(event.target.files));
  if(event.target.id==="composerAssetUpload"){
    const file=event.target.files[0];
    if(!file)return;
    const kind=assetFileKind(file);
    if(!kind){notify("请选择受支持的图片、视频或文本文件");return}
    selectComposerAsset({kind,file,name:file.name});
  }
});
document.addEventListener("click",event=>{
  const button=event.target.closest("button");
  if(!button)return;
  const data=button.dataset;
  if(button.id==="importAssets")$("#assetFiles").click();
  if(button.id==="uploadComposerAsset")$("#composerAssetUpload").click();
  if(data.composerAssetFilter){
    composerAssetFilter=data.composerAssetFilter;
    dockMenu.querySelectorAll("[data-composer-asset-filter]").forEach(tab=>tab.setAttribute("aria-pressed",String(tab===button)));
    renderComposerAssetChoices();
  }
  if(data.composerAssetId){
    const choice=composerAssetEntries().find(row=>row.id===data.composerAssetId);
    if(choice)selectComposerAsset(choice);
  }
  if(data.assetFilter){
    assetFilter=data.assetFilter;
    document.querySelectorAll("[data-asset-filter]").forEach(item=>item.setAttribute("aria-pressed",String(item.dataset.assetFilter===assetFilter)));
    renderAssetGrid();
  }
  if(data.assetId)showAsset(data.assetId);
  if(data.useAsset){
    const asset=activeAssets().find(item=>item.id===data.useAsset);
    if(!asset||asset.kind!=="image"||asset.job||!availableTool("image"))return;
    clearReference();
    if(asset.example)sourceAsset=true;
    else referenceImage={name:asset.name,url:URL.createObjectURL(asset.file),file:asset.file};
    mode="image";
    page="home";
    $("#dialog").close();
    refreshComposer();
  }
  if(data.renameAsset){
    const asset=localAssets.find(item=>item.id===data.renameAsset);
    if(!asset)return;
    openDialog("重命名资产",'<label for="assetName">名称</label><input class="dialoginput" id="assetName" maxlength="120" value="'+safe(asset.name)+'">','<button value="cancel">取消</button><button type="button" class="primary" data-save-asset="'+safe(asset.id)+'">保存名称</button>');
    $("#assetName").focus();
  }
  if(data.deleteAsset){
    const asset=activeAssets().find(item=>item.id===data.deleteAsset&&!item.example);
    if(!asset)return;
    openDialog("移入回收站",'<p>「'+safe(asset.name)+'」可在设置的回收站中恢复，保留 14 天。</p>','<button value="cancel">取消</button><button type="button" class="primary" data-confirm-delete-asset="'+safe(asset.id)+'">移入回收站</button>');
  }
  if(data.restoreAsset)void moveAssetToTrash(data.restoreAsset,false,button);
  if(data.saveAsset)updateAsset(data.saveAsset,button);
  if(data.confirmDeleteAsset)void moveAssetToTrash(data.confirmDeleteAsset,true,button);
});
async function updateAsset(id,button){
  const asset=localAssets.find(item=>item.id===id);
  const name=$("#assetName").value.trim();
  if(!asset||!name){notify("请输入资产名称");return}
  button.disabled=true;
  const {url,...row}=asset;
  try{
    await assetStore.put({...row,name});
    asset.name=name;
    $("#dialog").close();
    renderAssetGrid();
    notify("名称已更新");
  }catch{button.disabled=false;notify("保存名称失败")}
}
async function moveAssetToTrash(id,trash,button){
  const asset=trash?activeAssets().find(item=>item.id===id&&!item.example):null;
  if(trash&&!asset)return;
  const prompt=asset?.prompt||library.prompts.find(item=>item.id===id&&item.trashedAt);
  button.disabled=true;
  try{
    let changed;
    if(prompt)changed=setPromptTrash(id,trash);
    else{
      const fallback=asset?.job?{id,outputs:generatedMedia.get(id)}:undefined;
      changed=await assetStore.move(id,trash,fallback,asset?.job?{generated:true,name:asset.name,kind:asset.kind}:undefined);
    }
    await loadAssets();
    if(!changed){notify(trash?"未能移入回收站":"该资产已到期或已恢复");return}
    if(trash)$("#dialog").close();
    notify(trash?"已移入回收站，保留 14 天":"资产已恢复");
  }catch{notify(trash?"移入回收站失败":"恢复资产失败")}
  finally{button.disabled=false}
}
