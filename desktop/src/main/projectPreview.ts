import {BrowserWindow,session} from 'electron'
import {randomUUID} from 'node:crypto'

// Separate renderer with no preload, project URLs, network, downloads or script execution.
export async function previewPage(parent:BrowserWindow,source:string,capture:boolean,signal:AbortSignal){
  const isolated=session.fromPartition('preview-'+randomUUID())
  isolated.setPermissionRequestHandler((_w,_p,reply)=>reply(false))
  isolated.setPermissionCheckHandler(()=>false)
  isolated.on('will-download',e=>e.preventDefault())
  isolated.webRequest.onBeforeRequest((req,done)=>done({cancel:!req.url.startsWith('data:')}))
  const win=new BrowserWindow({parent,show:false,width:1200,height:800,useContentSize:true,autoHideMenuBar:true,
    webPreferences:{session:isolated,javascript:false,sandbox:true,nodeIntegration:false,contextIsolation:true,disableDialogs:true}})
  const web=win.webContents
  web.setWindowOpenHandler(()=>({action:'deny'}))
  web.on('will-navigate',event=>event.preventDefault())
  const close=()=>{if(!win.isDestroyed())win.destroy()}
  const timer=setTimeout(close,12000)
  signal.addEventListener('abort',close,{once:true})
  let keep=false
  try{
    signal.throwIfAborted()
    const policy='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'">'
    await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<!DOCTYPE html>'+policy+source))
    const metrics=await web.executeJavaScriptInIsolatedWorld(101,[{code:
      '({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,buttons:document.querySelectorAll("button").length})'}])
    signal.throwIfAborted()
    const output='静态页面（禁用脚本及外部资源） '+JSON.stringify(metrics)
    if(capture){
      const image=await web.capturePage()
      if(image.isEmpty())throw Error()
      return {output:output+'，截图已在客户端生成，未发送给模型。',image:image.toDataURL()}
    }
    win.setTitle('静态预览 · Deskflow')
    win.show()
    keep=true
    return {output}
  }finally{
    clearTimeout(timer)
    signal.removeEventListener('abort',close)
    if(!keep)close()
  }
}
