// Code is text throughout. Neither model HTML nor Prism token contents are inserted as markup.
(()=>{
  const page=50, expanded=new Map();
  const names={js:"JavaScript",javascript:"JavaScript",ts:"TypeScript",typescript:"TypeScript",py:"Python",python:"Python",html:"HTML",css:"CSS",json:"JSON",cpp:"C++",csharp:"C#",go:"Go",java:"Java",jsx:"JSX",tsx:"TSX",sql:"SQL",powershell:"PowerShell",bash:"Bash",text:"纯文本"};
  const aliases={"c++":"cpp","c#":"csharp",cs:"csharp",rs:"rust",sh:"bash",shell:"bash",ps1:"powershell",kt:"kotlin",vue:"html",rb:"ruby",mjs:"js",cjs:"js",htm:"html",md:"markdown"};
  const paths={copy:"M8 8h12v13H8z M15 5V3H3v13h2",check:"m4 12 5 5L20 6",more:"m6 9 6 6 6-6",up:"m6 15 6-6 6 6",code:"m7 6-6 6 6 6m10-12 6 6-6 6M14 4l-4 16"};
  const glyph=name=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
  function guessLanguage(source){
    const head=source.slice(0,3000);
    if(/^\s*(?:<!doctype html|<html\b|<div\b|<script\b)/i.test(head))return "html";
    if(/^\s*(?:def\s+\w+\(|from\s+\S+\s+import\s|import\s+\w+\s*$|class\s+\w+.*:\s*$)/m.test(head))return "python";
    if(/^\s*(?:const|let|var|function|export|import)\s+/m.test(head))return "js";
    if(/^\s*#include\b/m.test(head))return "cpp";
    if(/^\s*(?:SELECT|CREATE TABLE|INSERT INTO)\s/i.test(head))return "sql";
    return "text";
  }
  function tokenize(lines,lang){
    const languages=window.Prism?.languages;
    const grammar=languages&&Object.hasOwn(languages,lang)&&languages[lang];
    const text=lines.join("\n");
    if(!grammar||typeof grammar!=="object"||text.length>150000||lines.some(l=>l.length>12000))return null;
    const rows=[[]];
    function visit(token,kind="identifier"){
      if(Array.isArray(token)){for(const item of token)visit(item,kind);return}
      if(typeof token!=="string"){visit(token.content,token.type);return}
      token.split("\n").forEach((piece,i)=>{
        if(i)rows.push([]);
        if(piece)rows.at(-1).push([kind,piece]);
      });
    }
    try{visit(Prism.tokenize(text,grammar));return rows}catch{return null}
  }
  async function copyText(source){
    try{await navigator.clipboard.writeText(source);return}catch{}
    const field=document.createElement("textarea"),prior=document.activeElement;
    field.value=source;
    field.style.cssText="position:fixed;left:-10000px;top:0";
    document.body.append(field);
    try{field.select();if(!document.execCommand("copy"))throw Error()}
    finally{field.remove();prior?.focus({preventScroll:true})}
  }
  class DeskCode extends HTMLElement{
    connectedCallback(){
      if(this.ready){
        if(this.copyLabel)this.querySelector(".dc-copy").innerHTML=this.copyLabel;
        return;
      }
      this.ready=true;
      const changes=this.changes;
      this.source=changes?changes.filter(c=>!c.removed).map(c=>c.value).join(""):this.textContent;
      this.lines=[];
      this.marks=[];
      this.hunks=[];
      for(const c of changes||[{value:this.source}]){
        if(!c.value)continue;
        const mark=c.added?"added":c.removed?"removed":"";
        if(mark&&!this.marks.at(-1))this.hunks.push(this.lines.length);
        for(const line of c.value.replace(/\r\n?/g,"\n").replace(/\n$/,"").split("\n")){
          this.lines.push(line);this.marks.push(mark);
        }
      }
      const hint=(this.dataset.lang||guessLanguage(this.source)).toLowerCase().slice(0,30);
      this.lang=Object.hasOwn(aliases,hint)?aliases[hint]:hint;
      this.limit=expanded.get(this.dataset.key)||page;
      this.innerHTML='<div class="dc-head"><span class="dc-label">'+glyph("code")+'<b></b></span><span class="dc-count"></span><button type="button" class="dc-copy" aria-live="polite"></button></div><div class="dc-scroll" tabindex="0" role="region" aria-label="代码内容"><div class="dc-lines"></div></div><div class="dc-foot"><button type="button" class="dc-more"></button><button type="button" class="dc-up">'+glyph("up")+'收起</button></div>';
      const get=s=>this.querySelector(".dc-"+s);
      get("label").querySelector("b").textContent=Object.hasOwn(names,this.lang)?names[this.lang]:this.lang;
      this.list=get("lines");
      const copy=get("copy");
      const normal=glyph("copy")+(changes?"复制修改后代码":"复制代码");
      this.copyLabel=normal;
      copy.innerHTML=normal;
      copy.onclick=async()=>{
        try{await copyText(this.source);copy.innerHTML=glyph("check")+"已复制"}
        catch{copy.textContent="复制失败"}
        clearTimeout(this.timer);
        this.timer=setTimeout(()=>copy.innerHTML=normal,1600);
      };
      get("more").onclick=()=>this.show(this.limit+page);
      get("up").onclick=()=>{
        this.show(page);
        if(this.getBoundingClientRect().top<0)this.scrollIntoView({block:"start"});
      };
      if(this.hunks.length){
        let i=0;
        const jump=document.createElement("button");
        jump.type="button";jump.textContent="定位改动";
        jump.onclick=()=>{
          const start=this.hunks[i];
          jump.textContent="改动 "+(i+1)+"/"+this.hunks.length;
          i=(i+1)%this.hunks.length;
          this.show(Math.max(this.limit,Math.ceil((start+6)/page)*page));
          this.list.children[start]?.scrollIntoView({block:"center"});
        };
        copy.before(jump);
      }
      this.show(this.limit,true);
    }
    disconnectedCallback(){clearTimeout(this.timer)}
    show(limit,initial=false){
      this.limit=limit;
      const key=this.dataset.key;
      if(key&&!initial){
        if(limit===page)expanded.delete(key);else expanded.set(key,limit);
        if(expanded.size>200)expanded.delete(expanded.keys().next().value);
      }
      const total=this.lines.length,end=Math.min(total,limit);
      const previous=this.list.childElementCount;
      const visible=this.lines.slice(0,end),tokens=tokenize(visible,this.lang);
      const fragment=document.createDocumentFragment();
      for(let i=0;i<end;i++){
        const row=document.createElement("div");
        row.className="dc-row "+this.marks[i];
        row.dataset.num=(i+1)+(this.marks[i]==="added"?" +":this.marks[i]==="removed"?" −":"");
        if(tokens?.[i]){
          for(const [kind,text] of tokens[i]){
            const part=document.createElement("span");
            part.className="dc-"+kind;part.textContent=text;row.append(part);
          }
        }else row.textContent=visible[i];
        fragment.append(row);
      }
      this.list.replaceChildren(fragment);
      this.style.setProperty("--dc-digits",String(total).length+(this.changes?4:2)+"ch");
      this.querySelector(".dc-count").textContent=(end<total?end+" / ":"")+total+" 行";
      const more=this.querySelector(".dc-more"),up=this.querySelector(".dc-up");
      this.querySelector(".dc-foot").hidden=total<=page;
      more.hidden=end===total;up.hidden=end<=page;
      if(end<total)more.innerHTML=glyph("more")+"再看 "+Math.min(page,total-end)+" 行";
      if(initial)return;
      if(end>previous&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
        for(let i=previous;i<Math.min(end,previous+page);i++)this.list.children[i].animate(
          [{opacity:.1,transform:"translateY(-4px)"},{opacity:1,transform:"none"}],{duration:170,delay:Math.min(i-previous,10)*9,fill:"backwards"});
      }
      (more.hidden?up:more).focus({preventScroll:true});
    }
  }
  customElements.define("desk-code",DeskCode);
})();
