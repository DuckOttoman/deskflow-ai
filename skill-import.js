// Agent Skills. Parse locally, persist only reviewed instructions.
// js-yaml 4.3.3 (MIT), browser build in vendor/.
function parseSkillMarkdown(source){
  source=source.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
  const match=/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(source);
  if(!match||match[1].length>16384)throw Error("需要以 --- 分隔的 YAML 元数据");
  let data;
  try{
    data=jsyaml.load(match[1],{schema:jsyaml.FAILSAFE_SCHEMA,maxDepth:12});
  }catch{throw Error("YAML 格式错误或字段重复")}
  const name=data?.name;
  if(typeof name!=="string"||name.length>64||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))
    throw Error("name 仅支持小写字母、数字和单连字符，最多 64 字符");
  if(typeof data.description!=="string"||!data.description.trim()||data.description.length>1024)
    throw Error("请填写 description，最多 1024 字符");
  const body=source.slice(match[0].length).replace(/^(?:[ \t]*\n)+/,"").trimEnd();
  if(!body.trim()||body.includes("\0")||body.length>48000)throw Error("正文需为 1 至 48000 字符");
  return {id:"md:"+name,name,summary:data.description.trim(),body,format:"markdown",enabled:true};
}
async function readSkillFile(file){
  if(!/^skill\.md$/i.test(file.name)||file.size>196608)throw Error("请选择不超过 192 KB 的 SKILL.md");
  let source;
  try{source=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer())}
  catch{throw Error("请使用 UTF-8 编码的文件")}
  return parseSkillMarkdown(source);
}
function persistSkills(rows){
  const previous=prefs.installedSkills;
  prefs.installedSkills=rows;
  if(!save()){
    prefs.installedSkills=previous;
    return false;
  }
  return true;
}
customElements.define("installed-skills",class extends HTMLElement{
  connectedCallback(){
    this.draw();
    this.onchange=async e=>{
      const files=Array.from(e.target.files||[]),file=files[0];
      if(!file)return;
      e.target.value="";
      try{
        const data=e.target.webkitdirectory?await readSkillFolder(files):{item:await readSkillFile(file)};
        this.preview=data.item;
        this.blobs=data.blobs;
        this.removing=null;
        this.draw();
      }catch(error){notify(error.message)}
    };
    this.onclick=async e=>{
      const resource=e.target.closest("[data-file],[data-download]");
      if(resource){
        const item=this.preview||prefs.installedSkills.find(s=>s.id===resource.closest("article").dataset.skill);
        const idx=Number(resource.dataset.file??resource.dataset.download);
        try{
          const blob=this.preview?this.blobs[idx]:await packageFile(item,idx);
          if(resource.hasAttribute("data-download")){
            const a=document.createElement("a");
            a.href=URL.createObjectURL(blob);a.download=item.files[idx].path.split("/").pop();a.click();
            setTimeout(()=>URL.revokeObjectURL(a.href),30000);
          }else{
            const row=resource.parentElement,previous=row.querySelector("pre");
            if(previous)return previous.remove();
            const preview=document.createElement("pre");
            preview.translate=false;preview.textContent=await packageText(blob);row.append(preview);
          }
        }catch{notify("无法读取技能文件，请检查大小或编码")}
        return;
      }
      if(this.busy)return;
      const button=e.target.closest("button[data-skill-action]");
      if(!button)return;
      const action=button.dataset.skillAction;
      const rows=prefs.installedSkills||[];
      const id=button.dataset.id;
      if(action==="folder")return this.querySelector("[webkitdirectory]").click();
      if(action==="pick")return this.querySelector("input").click();
      if(action==="remove"){this.removing=id;this.draw();return}
      if(action==="install"&&this.preview){
        const item=this.preview;
        const existing=rows.find(s=>s.id===item.id);
        if(item.pack){
          this.busy=true;
          try{await packageStore(item.pack,"put",this.blobs)}
          catch{return notify("技能包保存失败")}
          finally{this.busy=false}
          if(this.cancelled||!this.isConnected||prefs.installedSkills&&rows!==prefs.installedSkills){
            await packageStore(item.pack,"delete");return;
          }
        }
        if(!persistSkills([{...item,enabled:existing?.enabled??true},...rows.filter(s=>s.id!==item.id)])){
          if(item.pack)await packageStore(item.pack,"delete");
          return;
        }
        if(existing?.pack)packageStore(existing.pack,"delete").catch(()=>notify("旧资源清理失败"));
        if(pendingSkill?.id===item.id)pendingSkill=null;
        notify(existing?"技能已更新":"技能已安装");
        if(this.hasAttribute("inline")){
          this.finish?.({installed:true,name:item.name,enabled:existing?.enabled??true,files:item.files?.length||0,updated:!!existing});
        }
      }
      if(action==="toggle"||action==="uninstall"&&this.removing===id){
        const next=action==="toggle"?rows.map(s=>s.id===id?{...s,enabled:!s.enabled}:s):rows.filter(s=>s.id!==id);
        if(!persistSkills(next))return;
        const old=rows.find(s=>s.id===id);
        if(action==="uninstall"&&old?.pack)packageStore(old.pack,"delete").catch(()=>notify("旧资源清理失败"));
        if(pendingSkill?.id===id)pendingSkill=null;
      }
      if(action==="cancel"&&this.hasAttribute("inline"))this.finish?.({failed:true,output:"用户取消，未安装"});
      this.preview=null;this.blobs=null;
      this.removing=null;
      this.draw();
    };
  }
  draw(){
    const rows=prefs.installedSkills||[];
    const button=(action,label,id="",primary=false)=>'<button type="button" data-skill-action="'+action+'" data-id="'+safe(id)+'" class="'+(primary?'primary':'')+'">'+label+'</button>';
    const show=item=>'<strong translate="no">'+safe(item.name)+'</strong><p translate="no">'+safe(item.summary)+'</p>'+(item.origin?'<small translate="no">'+safe(item.origin.url)+' · '+safe(item.origin.revision.slice(0,12))+'</small>':"");
    const body=item=>'<pre translate="no" tabindex="0">'+safe(item.body)+'</pre>';
    const item=this.preview;
    const old=item&&rows.find(s=>s.id===item.id);
    this.innerHTML='<header><strong>已安装技能 · '+rows.length+'</strong><input type="file" hidden accept=".md"><input type="file" hidden webkitdirectory multiple>'+
      (item?"":button("pick","安装 SKILL.md")+button("folder",icon("plus")+"安装技能包","",true))+'</header>'+
      '<p>选择含 SKILL.md 的文件夹，导入 scripts、references 和 assets。选用时正文发送给模型，客户端智能体可经审批读取文本、运行沙盒 JS。</p>'+
      (item?'<article class="skill-preview">'+show(item)+body(item)+packageList(item)+
        (old?'<p>将替换同名技能，保留启用状态。</p>':'')+
        '<footer>'+button("cancel","取消")+button("install",old?"确认替换":"确认安装","",true)+'</footer></article>':
        (this.hasAttribute("inline")?[]:rows).map(s=>'<article data-skill="'+safe(s.id)+'"><header><small>SKILL.md</small><span>'+(s.enabled?"已开启":"已关闭")+'</span></header>'+show(s)+
          '<details><summary>查看正文</summary>'+body(s)+'</details>'+packageList(s)+'<footer>'+
          (this.removing===s.id?button("cancel","取消")+button("uninstall","确认卸载",s.id,true):
            button("remove","卸载",s.id)+button("toggle",s.enabled?"停用":"启用",s.id))+'</footer></article>').join(""));
  }
});
