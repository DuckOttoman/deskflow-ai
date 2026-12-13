import type {BrowserWindow} from 'electron'
import {setTimeout as delay} from 'node:timers/promises'

export const topics={grades:'成绩',rank:'排名',schedule:'课表',rules:'规章制度'}
export type Topic=keyof typeof topics

// Runs in an isolated world. Only known, read-only menu labels can be activated.
// No credentials, cookies, inputs, URL parameters or full-page text are returned.
export function inspectPortal(kind:Topic,action:string){
  const visible=(e:Element)=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'
  const txt=(e:Element)=>(e as HTMLElement).innerText?.trim()||''
  if(Array.from(document.querySelectorAll('input[type=password]')).some(visible))return {login:true}
  const labels={
    grades:['学生成绩查询','个人成绩查询','学业成绩查询','成绩查询','我的成绩','课程成绩查询'],
    rank:['个人排名查询','成绩排名查询','学业排名查询','个人排名','我的排名','绩点排名查询'],
    schedule:['学生课表查询','个人课表查询','学生个人课表','我的课表','课表查询','个人课表'],
    rules:['规章制度','教学规章制度','管理制度','学生手册','政策法规']
  }
  if(action==='read'){
    if(kind==='rules'){
      const articles=Array.from(document.querySelectorAll('article,.wp_articlecontent,.v_news_content,#vsb_content')).filter(visible)
      const body=articles.map(txt).find(s=>s.length>100&&/规定|办法|制度|条例/.test(s))
      if(body)return {output:body.slice(0,9000)}
      const links=Array.from(document.querySelectorAll('a[href]')).filter(visible).filter(a=>/管理办法|实施细则|管理规定|奖学金|学籍管理|学生手册|条例/.test(txt(a)))
        .map(a=>txt(a).slice(0,120)).filter(s=>s.length>=6)
      if(links.length)return {output:'仅检索到制度标题，未取得条文：\n'+[...new Set(links)].slice(0,40).join('\n')}
    }
    for(const table of Array.from(document.querySelectorAll('table,[role=grid]')).filter(visible)){
      const lines=Array.from(table.querySelectorAll('tr,[role=row]')).filter(visible).map(row=>
        Array.from(row.querySelectorAll(':scope>td,:scope>th,:scope>[role=gridcell],:scope>[role=columnheader]'))
          .map(c=>txt(c).replace(/\s+/g,' ')).join('\t')).filter(s=>s.trim())
      const head=lines.slice(0,3).join(' ')
      if(lines.length<2||!({grades:/成绩|绩点|分数/,rank:/排名|名次|位次/,schedule:/星期一|周一|节次|上课时间/,rules:/规章制度|规章名称/}[kind]).test(head))continue
      if(kind==='grades'&&!/课程|科目|学分/.test(head))continue
      if(/学号|姓名|身份证|手机号码/.test(head)||kind==="rank"&&lines.length>4&&!/个人|本人|我的/.test(head))continue
      const selected=Array.from(document.querySelectorAll('select')).filter(visible).map(e=>e.selectedOptions[0]?.text||'').filter(t=>/^([0-9]{4}|第).*(年|学期|周)/.test(t))
      return {output:[...selected,...lines].join('\n').slice(0,9000)}
    }
    return {}
  }
  const menu=action==='target'?labels[kind]:action==='query'?['查询']:action==='section'?['信息查询','教务管理']:['教务管理系统','教务系统','教学管理信息服务平台']
  const candidates=Array.from(document.querySelectorAll('a,button,[role=menuitem],[role=button]')).filter(visible)
  for(const label of menu){
    const element=candidates.find(el=>txt(el).replace(/\s/g,'')===label) as HTMLElement|undefined
    if(!element||element.closest('form:has(input[type=password])'))continue
    if(action==='query'&&!labels[kind].some(t=>document.title.includes(t)||Array.from(document.querySelectorAll('h1,h2,h3,.panel-title,.breadcrumb')).some(e=>txt(e).includes(t))))continue
    element.click()
    return {clicked:label}
  }
  return {}
}

export async function queryPage(win:BrowserWindow,domain:string,kind:Topic,signal:AbortSignal){
  const seen=new Set<string>()
  let login=false
  for(let attempt=0;attempt<17;attempt++){
    signal.throwIfAborted()
    if(win.isDestroyed())throw Error('登录窗口已关闭')
    const frames=win.webContents.mainFrame.framesInSubtree.filter(frame=>{
      try{const u=new URL(frame.url);return u.protocol==='https:'&&(u.hostname===domain||u.hostname.endsWith('.'+domain))}catch{return false}
    })
    let clicked=false
    login=false
    for(const action of ['read','target','query','section','menu']){
      if(seen.has(action)||(action==='menu'||action==='section')&&seen.has('target')||action==='query'&&attempt<3)continue
      for(const frame of frames){
        const code='('+inspectPortal.toString()+')('+JSON.stringify(kind)+','+JSON.stringify(action)+')'
        const result=await frame.executeJavaScript(code).catch(()=>null) as {login?:boolean,output?:string,clicked?:string}|null
        if(result?.login){login=true;continue}
        if(typeof result?.output==="string"&&result.output)return {output:result.output.slice(0,9000),host:new URL(frame.url).hostname}
        if(result?.clicked){seen.add(action);clicked=true;break}
      }
      if(clicked)break
    }
    if(login&&attempt>2&&!seen.size)break
    await delay(450,undefined,{signal})
  }
  throw Error(login?'请先在学校认证窗口完成登录或二次验证':'未找到可确认的个人数据，可能是栏目或表格结构不同')
}
