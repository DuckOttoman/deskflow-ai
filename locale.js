// UI strings only. Never translate model inputs, stored records or control values.
window.uiLocale=(()=>{
  const languages={"zh-CN":"简体中文",en:"English",ko:"한국어",ja:"日本語",ru:"Русский",fr:"Français"};
  const codes=Object.keys(languages);
  const catalog=new Map(window.deskflowStrings.map(row=>[row[0],row]));
  const original=new WeakMap();
  const ignore='script,style,svg,pre,code,textarea,[translate=no],[contenteditable],.typed-line,.message-markdown,.conversation-entry,.conversation-timeline>header,.todo,.job-title,.recent-task-copy strong,.asset-caption strong,.composer-asset-name strong,.trash-category strong,.attachment,.used-skill,.project-chip,.agent-log,.generation-prompt,.identity strong,.settings-model-identity,.directory article>div:first-of-type,.model-label';
  let column=0;
  function t(value){
    if(!column||!value)return value;
    const row=catalog.get(value);
    if(row)return row[column];
    const count=value.match(/^(.+?) (· ?\d*|·)$/);
    if(count&&catalog.has(count[1]))return t(count[1])+' '+count[2];
    const unit=value.match(/^(\d+) (项|步)$/);
    if(unit)return unit[1]+' '+t(unit[2]);
    const history=value.match(/^(\d+) 轮 · ([\d.]+) 万字符(（默认）)?$/);
    if(history)return history[1]+' '+t('轮')+' · '+Math.round(+history[2]*10000).toLocaleString(codes[column])+' '+t('字符')+(history[3]?' ('+t('默认')+')':'');
    return value.includes(" · ")?value.split(" · ").map(part=>catalog.get(part)?.[column]||part).join(" · "):value;
  }
  // Remember source labels across language changes, including persistent desktop controls.
  function update(node,key,value){
    const saved=original.get(node);
    const last=saved?.[key];
    const source=last?.translated===value?last.source:value;
    if(!source||!/[一-龥]/.test(source))return;
    const translated=source.replace(source.trim(),()=>t(source.trim()));
    if(translated===value)return;
    const record=saved||{};
    record[key]={source,translated};
    original.set(node,record);
    if(key==='text')node.data=translated;
    else node.setAttribute(key,translated);
  }
  function visit(node){
    if(node.nodeType===3){
      if(node.parentElement&&!node.parentElement.closest(ignore)&&!node.parentElement.matches("option:not([value])"))update(node,'text',node.data);
      return;
    }
    if(node.nodeType!==1||node.matches('style,script,svg,pre,code,[translate=no],.message-markdown,.typed-line'))return;
    for(const key of ['aria-label','placeholder','title','data-tip','data-tooltip']){
      if(node.hasAttribute(key))update(node,key,node.getAttribute(key));
    }
    if(node.matches('option:not([value]),textarea'))return;
    for(const child of node.childNodes)visit(child);
  }
  const observer=new MutationObserver(records=>{
    for(const change of records){
      if(!change.target.isConnected)continue;
      if(change.type==='attributes')update(change.target,change.attributeName,change.target.getAttribute(change.attributeName));
      else if(change.type==='characterData')visit(change.target);
      else if(!change.target.closest?.(ignore))for(const node of change.addedNodes)if(node.isConnected)visit(node);
    }
  });
  function set(code){
    observer.disconnect();
    column=Math.max(0,codes.indexOf(code));
    document.documentElement.lang=codes[column];
    document.title=t('栖序 · 创作空间');
    visit(document.body);
    if(column)observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-label','placeholder','title','data-tip','data-tooltip']});
  }
  function selector(){
    return '<label class="language-setting"><span><strong>界面语言</strong><small>仅更改界面语言，不翻译对话和文件。</small></span><select data-pref="language" aria-label="界面语言">'+
      codes.map((id,i)=>'<option translate="no" lang="'+id+'" value="'+id+'" '+(column===i?'selected':'')+'>'+languages[id]+'</option>').join('')+'</select></label>';
  }
  return {set,t,selector};
})();
