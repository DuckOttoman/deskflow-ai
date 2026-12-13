customElements.define("workflow-library",class extends HTMLElement{
  connectedCallback(){
    if(this.hasAttribute("inline"))return;
    this.draw();
    this.onclick=e=>{
      const b=e.target.closest("button");
      if(!b)return;
      const {edit,remove,step}=b.dataset;
      if(edit!==undefined)this.edit(workflows().find(s=>s.id===edit));
      if(remove&&confirm("删除这项技能？")){
        prefs.skills=prefs.skills.filter(s=>s.id!==remove);
        if(pendingSkill?.id===remove)pendingSkill=null;
        save();this.draw();
      }
      if(step==="cancel")this.draw();
      if(step==="add"){
        const list=this.querySelector("ol");
        if(list.children.length>=12)return notify("最多添加 12 个步骤");
        list.insertAdjacentHTML("beforeend",this.step(""));
        list.lastElementChild.querySelector("textarea").focus();
      }
      if(step==="remove"){
        if(this.querySelectorAll("li").length<=1)return notify("至少保留一个步骤");
        b.closest("li").remove();
      }
      if(step==="up"){
        const li=b.closest("li");
        if(li.previousElementSibling)li.parentElement.insertBefore(li,li.previousElementSibling);
      }
    };
    this.onsubmit=e=>{
      e.preventDefault();
      const data=new FormData(e.target);
      const value=k=>String(data.get(k)||"").trim();
      const steps=data.getAll("step").map(v=>v.trim());
      if(!value("name")||steps.some(s=>!s))return notify("请填写名称及每一步的操作");
      if(steps.join("").length>6000)return notify("所有步骤合计最多 6000 字");
      const rows=prefs.skills??=[];
      const item={id:this.editId||conversationId(),name:value("name"),summary:value("summary"),steps,output:value("output")};
      const index=rows.findIndex(s=>s.id===item.id);
      if(index>=0)rows[index]=item;else rows.unshift(item);
      save();this.draw();notify("技能已保存");
    };
  }
  step(text){
    return `<li><textarea required name="step" maxlength="6000" rows="2" aria-label="操作步骤" placeholder="描述具体动作，例如提取原文中的实验数据">${safe(text)}</textarea>
      <button type="button" data-step="up" aria-label="上移步骤" title="上移步骤">↑</button><button type="button" data-step="remove" aria-label="删除步骤" title="删除步骤">×</button></li>`;
  }
  edit(skill){
    this.editId=prefs.skills?.some(s=>s.id===skill?.id)?skill.id:null;
    this.innerHTML=`<form><header><strong>${this.editId?"编辑技能":"新建技能"}</strong><button type="button" data-step="cancel">取消</button><button type="submit" class="primary">保存技能</button></header>
      <label>技能名称<input name="name" required maxlength="40" value="${safe(skill?.name)}" placeholder="例如，提炼论文要点"></label>
      <label>适用场景<input name="summary" maxlength="120" value="${safe(skill?.summary)}" placeholder="在什么情况下使用这套流程？"></label>
      <strong>操作步骤</strong><ol>${(skill?.steps||[""]).map(s=>this.step(s)).join("")}</ol>
      <button type="button" data-step="add">${icon("plus")}增加步骤</button>
      <label>交付要求<textarea name="output" rows="2" maxlength="800" placeholder="例如，输出对比表并附上出处">${safe(skill?.output)}</textarea></label></form>`;
    this.querySelector("input").focus();
  }
  draw(){
    const card=(skill,builtin)=>`<article>
      <header><strong>${safe(skill.name)}</strong><small>${skill.steps.length} 步</small></header>
      <p>${safe(skill.summary||skill.steps[0].slice(0,90))}</p>
      <details><summary>查看流程</summary><ol>${skill.steps.map(s=>'<li>'+safe(s)+'</li>').join("")}</ol>
        ${skill.output?'<strong>交付要求</strong><p>'+safe(skill.output)+'</p>':""}</details>
      <footer>${builtin?"":'<button type="button" data-remove="'+safe(skill.id)+'">删除</button>'}
      <button type="button" data-edit="${safe(skill.id)}">${builtin?"以此新建":"编辑流程"}</button></footer></article>`;
    const local=typeof portalSkills==="undefined"?[]:portalSkills;
    const own=workflows().filter(s=>s.format!=="markdown"&&!starterSkills.includes(s));
    this.innerHTML=`<installed-skills></installed-skills>${local.length?'<header><strong>本地连接器技能</strong></header><section>'+local.map(s=>card(s,true)).join("")+'</section>':""}<header><strong>我的技能 · ${own.length}</strong><button type="button" class="primary" data-edit="">${icon("plus")}新建技能</button></header>
      ${own.length?'<section>'+own.map(s=>card(s,false)).join("")+'</section>':'<p>从下方模板开始，或为常做的任务编排自己的步骤。</p>'}
      <header><strong>内置流程</strong></header><section>${starterSkills.map(s=>card(s,true)).join("")}</section>`;
  }
});
