const assetStore = (() => {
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
  async function run(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("media", mode);
      const request = action(transaction.objectStore("media"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error || request.error);
    });
  }
  return {
    all: () => run("readonly", store=>store.getAll()),
    put: row => run("readwrite", store=>store.put(row)),
    remove: id => run("readwrite", store=>store.delete(id))
  };
})();
const assetTypes = new Set(["image/png","image/jpeg","image/webp","video/mp4","video/webm"]);
const exampleAsset = {id:"valley",name:"云谷观测站",kind:"image",url:"valley.webp",example:true};
const assetFilters = [["all","全部"],["image","图片"],["video","视频"],["job","生成记录"],["prompt","提示词"]];
let localAssets=[], assetFilter="all", assetQuery="", assetLoad="读取本地资产…";
const generatedMedia=new Map();

function activeAssets(){
  const jobs=lists().filter(job=>["image","video"].includes(job.mode)&&["演示完成","已生成"].includes(job.status)).map(job=>({
    id:job.id,name:job.title,kind:job.mode,job:true,generated:job.status==="已生成"
  }));
  const prompts=activeUserPrompts().map(prompt=>({id:prompt.id,name:prompt.title,kind:"prompt",prompt}));
  return [exampleAsset,...localAssets,...prompts,...jobs];
}
function formatAssetSize(bytes){
  return bytes>=1024*1024?(bytes/(1024*1024)).toFixed(1)+" MB":Math.max(1,Math.round(bytes/1024))+" KB";
}
function assetCardMarkup(asset){
  const cover=asset.prompt?'<div class="asset-cover asset-record">'+icon("book")+'<span>'+ (asset.prompt.media==="video"?"视频提示词":"图片提示词")+'</span></div>':asset.job?'<div class="asset-cover asset-record">'+icon(asset.kind)+'<span>'+(asset.generated?"生成结果":"演示记录")+'</span></div>':
    asset.kind==="video"?'<div class="asset-cover asset-record">'+icon("video")+'<span>视频</span></div>':
    '<img class="asset-cover" loading="lazy" src="'+safe(asset.url)+'" alt="">';
  const meta=asset.prompt?"自建提示词":asset.example?"示例素材":asset.job?(asset.generated?"模型生成":"前端演示 · 无媒体文件"):formatAssetSize(asset.file.size)+" · 本地文件";
  return '<button type="button" class="managed-asset" data-asset-id="'+safe(asset.id)+'">'+cover+'<span class="asset-caption"><strong>'+safe(asset.name)+'</strong><small>'+meta+'</small></span></button>';
}
function renderAssetGrid(){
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
  return '<section class="asset-page"><div class="asset-heading"><div><h1 class="page-title">资产</h1><p>管理本地图片、视频、自建提示词和生成记录。</p></div><button type="button" class="primary" id="importAssets">'+icon("plus")+'导入资产</button><input type="file" id="assetFiles" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm" multiple hidden></div><div class="asset-toolbar"><div class="asset-filters" role="group" aria-label="资产类型">'+assetFilters.map(([id,name])=>'<button type="button" data-asset-filter="'+id+'" aria-pressed="'+(id===assetFilter)+'">'+name+'</button>').join("")+'</div><input type="search" id="assetSearch" aria-label="搜索资产" placeholder="搜索资产" value="'+safe(assetQuery)+'"></div><p id="assetStatus" class="asset-status" role="status"></p><div id="assetGrid" class="asset-grid"></div></section>';
}
function showAsset(id){
  const asset=activeAssets().find(item=>item.id===id);
  if(!asset)return;
  if(asset.prompt){showUserPromptAsset(asset.prompt);return}
  if(asset.job){jobDetail(id);return}
  const preview=asset.kind==="image"
    ?'<img class="preview-image" src="'+safe(asset.url)+'" alt="'+safe(asset.name)+'">'
    :'<video class="asset-video" controls playsinline preload="metadata" src="'+safe(asset.url)+'"></video>';
  const actions=(asset.example?"":'<button type="button" class="asset-detail-action" data-rename-asset="'+safe(id)+'">重命名</button><button type="button" class="asset-detail-action" data-delete-asset="'+safe(id)+'">移除</button>')+
    (asset.kind==="image"&&availableTool("image")?'<button type="button" class="primary" data-use-asset="'+safe(id)+'">用作参考图</button>':close);
  openDialog(asset.name,preview,actions);
}
async function loadAssets(){
  try{
    for(const item of await assetStore.all()){
      if(item.outputs){generatedMedia.set(item.id,item.outputs);continue}
      localAssets.push({...item,url:URL.createObjectURL(item.file)});
    }
    localAssets.sort((a,b)=>b.created-a.created);
    assetLoad="";
  }catch{assetLoad="当前浏览器未开放本地资产存储";}
  renderAssetGrid();
  const current=currentConversation();
  if(current)state.jobs.filter(job=>job.conversation===current.id&&job.status==="已生成").forEach(refreshGenerationAnswer);
}
async function importAssets(files){
  let accepted=0, skipped=0;
  for(const file of files){
    if(!assetTypes.has(file.type)||!file.size||file.size>25*1024*1024){skipped++;continue}
    const row={id:crypto.randomUUID?.()||Date.now()+"-"+accepted,name:file.name,kind:file.type.startsWith("image/")?"image":"video",file,created:Date.now()};
    try{
      await assetStore.put(row);
      localAssets.unshift({...row,url:URL.createObjectURL(file)});
      accepted++;
    }catch{
      notify("无法保存资产，可能是浏览器存储限制");
      break;
    }
  }
  if(accepted){assetFilter="all";assetQuery="";if(page==="assets")render();notify("已导入 "+accepted+" 项"+(skipped?"，跳过 "+skipped+" 项不受支持的文件":""))}
  else if(skipped)notify("请选择 25 MB 以内的 PNG、JPG、WebP、MP4 或 WebM 文件");
}

document.addEventListener("input",event=>{
  if(event.target.id!=="assetSearch")return;
  assetQuery=event.target.value;
  renderAssetGrid();
});
document.addEventListener("change",event=>{
  if(event.target.id==="assetFiles")importAssets(Array.from(event.target.files));
});
document.addEventListener("click",event=>{
  const button=event.target.closest("button");
  if(!button)return;
  const data=button.dataset;
  if(button.id==="importAssets")$("#assetFiles").click();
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
    const asset=localAssets.find(item=>item.id===data.deleteAsset);
    if(!asset)return;
    openDialog("移除资产",'<p>移除「'+safe(asset.name)+'」在工作台里的副本？原始文件保留在原位置。</p>','<button value="cancel">取消</button><button type="button" class="primary" data-confirm-delete-asset="'+safe(asset.id)+'">移除</button>');
  }
  if(data.saveAsset)updateAsset(data.saveAsset,button);
  if(data.confirmDeleteAsset)deleteAsset(data.confirmDeleteAsset,button);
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
async function deleteAsset(id,button){
  const asset=localAssets.find(item=>item.id===id);
  if(!asset)return;
  button.disabled=true;
  try{
    await assetStore.remove(id);
    URL.revokeObjectURL(asset.url);
    localAssets=localAssets.filter(item=>item.id!==id);
    $("#dialog").close();
    renderAssetGrid();
    notify("已移除本地副本");
  }catch{button.disabled=false;notify("移除失败")}
}
