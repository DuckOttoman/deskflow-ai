import type { DatabaseSync } from 'node:sqlite'

const defaults = { projectManage:true, projectCheck:true, projectGit:true, projectPreview:true, autoReadCode:true, fullCode:false, autoCode:false, autoDocs:false, enabled:true, read:true, write:true, page:true, search:true, mcp:true }
type Scope = keyof typeof defaults
type Action = {type:string, agentId?:string, args?:Record<string,unknown>, tool?:string, id?:number, runId?:string}
type Outcome = {error?:string, cancelled?:boolean, failed?:boolean}

function operation(a:Action):[Scope,string]|undefined {
  switch(a.type){
    case 'portalQuery': return ['page','校园查询']
    case 'githubSkill': return ['page','从 GitHub 下载技能']
    case 'skillFile': return a.tool==='skillRun'?['projectCheck','技能脚本']:['read','技能文件']
    case 'search': return ['search','网页搜索']
    case 'add': return ['mcp','连接 MCP 服务']
    case 'tools': return ['mcp','获取工具目录']
    case 'call': return ['mcp','MCP · '+(a.tool?.match(/^[\w.-]{1,80}$/)?.[0]||'调用工具')]
    case 'code':{
      const names:Record<string,string>={codeEdit:'写入代码',codeList:'查看源码目录',codeRead:'读取源码',searchCode:'搜索源码',createDirectory:'创建项目目录',moveFile:'移动源码',deleteFile:'移入回收站',gitStatus:'Git 状态',gitDiff:'Git 差异',runCommand:'终端检查',runTests:'沙盒测试',previewPage:'静态预览',screenshot:'页面截图'}
      const tool=a.tool||''
      const scope:Scope=['moveFile','deleteFile','createDirectory'].includes(tool)?'projectManage':
        ['runCommand','runTests'].includes(tool)?'projectCheck':
        ['gitStatus','gitDiff'].includes(tool)?'projectGit':
        ['previewPage','screenshot'].includes(tool)?'projectPreview':
        tool==='codeEdit'?'write':'read'
      return [scope,names[tool]||'未知项目工具']
    }
    case 'computer':
      switch(a.tool){
        case 'files': return ['read','查找文件']
        case 'read': return ['read','读取文件']
        case 'write': return ['write','创建文件']
        case 'page': return ['page','读取网页']
        default: return ['enabled','未知操作']
      }
  }
}

// Only the file handler can attest that the target does not yet exist.
function canAuto(policy:typeof defaults,a:Action,newFile=false){
  if(!a.runId||a.runId.startsWith('wx-'))return false
  if(a.type==='code'&&policy.fullCode)return ['codeList','codeRead','codeEdit'].includes(a.tool||'')
  const file=a.args?.file
  const sensitive=/(?:secret|credential|passw(?:or)?d|token|api[-_.]?key|private[-_.]?key|[/. _-]keys?\b|^keys?\b|密钥|密码|凭据|私钥|令牌)/i
  if(a.type==='code'&&policy.autoReadCode&&a.tool==='codeRead')return typeof file==='string'&&!sensitive.test(file)
  if(a.type==='code'&&policy.autoCode){
    if(a.tool==='codeList')return true
    if(typeof file!=='string'||sensitive.test(file))return false
    return a.tool==='codeRead'||(a.tool==='codeEdit'&&newFile)
  }
  if(a.type==='computer'&&policy.autoDocs){
    if(a.tool==='files')return true
    return typeof file==='string'&&!sensitive.test(file)&&(a.tool==='read'||a.tool==='write')
  }
  return false
}

export function toolPermissions(db:DatabaseSync){
  db.exec(`
    CREATE TABLE IF NOT EXISTS tool_policy(scope TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tool_audit(
      id INTEGER PRIMARY KEY, started INTEGER NOT NULL, scope TEXT NOT NULL,
      label TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL
    );
    UPDATE tool_audit SET status='中断' WHERE status='进行中';
  `)
  const parentScope=(scope:Scope)=>scope==='projectManage'?'write':scope.startsWith('project')?'read':scope
  const active=new Map<AbortController,Scope>()
  const automatic=new Map<AbortController,string>()
  const record=db.prepare('INSERT INTO tool_audit(started,scope,label,source,status) VALUES (?,?,?,?,?)')
  const finish=db.prepare('UPDATE tool_audit SET status=? WHERE id=?')
  const trim=db.prepare('DELETE FROM tool_audit WHERE id IN (SELECT id FROM tool_audit WHERE status!=? ORDER BY id DESC LIMIT -1 OFFSET 200)')
  const flags=()=>{
    const values={...defaults}
    const rows=db.prepare('SELECT * FROM tool_policy').all()
    // Preserve explicit choices from versions with only manual, auto and full.
    if(rows.some(row=>row.scope==='autoCode'||row.scope==='fullCode'))values.autoReadCode=false
    for(const row of rows){
      const scope=String(row.scope)
      if(Object.hasOwn(defaults,scope))values[scope as Scope]=!!row.enabled
    }
    return values
  }
  const snapshot=()=>({flags:flags(),events:db.prepare('SELECT started,scope,label,source,status FROM tool_audit ORDER BY id DESC LIMIT 200').all()})
  function codeMode(mode:string){
    if(!['manual','read','auto','full'].includes(mode))throw Error('审批策略无效')
    db.prepare("INSERT OR REPLACE INTO tool_policy VALUES ('fullCode',?),('autoCode',?),('autoReadCode',?)").run(Number(mode==='full'),Number(mode==='auto'),Number(mode==='read'))
    for(const [controller,scope] of automatic)if(scope==='code')controller.abort()
    return snapshot()
  }
  function change(scope:string,value:boolean){
    if(scope==='fullCode'||scope==='autoCode'||scope==='autoReadCode'){
      if(typeof value!=='boolean')throw Error('权限选项无效')
      return codeMode(value?(scope==='fullCode'?'full':scope==='autoReadCode'?'read':'auto'):'manual')
    }
    if(!Object.hasOwn(defaults,scope)||typeof value!=='boolean')throw Error('权限选项无效')
    db.prepare('INSERT OR REPLACE INTO tool_policy VALUES (?,?)').run(scope,Number(value))
    if(!value)for(const [controller,current] of active){
      if(scope==='enabled'||scope===current||scope===parentScope(current)||(scope==='autoDocs'&&automatic.get(controller)==='computer'))controller.abort()
    }
    return snapshot()
  }
  function allowedService(id?:number,agentId?:string){
    const row=db.prepare("SELECT content FROM documents WHERE name='deskflow-ui-v1'").get()
    const pref=row&&JSON.parse(String(row.content))?.preferences
    if(!Array.isArray(pref?.agentServices)||!pref.agentServices.includes(id))return false
    const ids=pref.agentTools?.[agentId||'']?.ids
    return Array.isArray(ids)&&ids.includes(id)
  }
  async function guard(a:Action,controller:AbortController,execute:(auto:(newFile?:boolean)=>boolean)=>Promise<unknown>){
    const action=operation(a)
    if(!action)return execute(()=>false)
    const [scope,label]=action
    const policy=flags()
    const source=a.runId?.startsWith('wx-')?'微信':a.runId?'智能体':'手动'
    const denied=!policy.enabled||!policy[scope]||!policy[parentScope(scope)]||(scope==='mcp'&&a.runId&&!allowedService(a.id,a.agentId))
    const id=record.run(Date.now(),scope,label,source,denied?'已拦截':'进行中').lastInsertRowid
    if(denied){
      trim.run('进行中')
      return {error:!policy.enabled?'工具调用已暂停，可在「权限与日志」中恢复。':'此操作未获授权，请检查权限与连接器设置。'}
    }
    active.set(controller,scope)
    if(a.type==='code'&&policy.fullCode&&['codeRead','codeEdit','codeList'].includes(a.tool||'')&&!a.runId?.startsWith('wx-'))automatic.set(controller,a.type)
    const auto=(newFile=false)=>{
      controller.signal.throwIfAborted()
      if(!canAuto(policy,a,newFile)||!canAuto(flags(),a,newFile))return false
      automatic.set(controller,a.type)
      db.prepare('UPDATE tool_audit SET label=? WHERE id=?').run(label+' · 自动审批',id)
      return true
    }
    let status='失败'
    try{
      const result=await execute(auto) as Outcome
      if(controller.signal.aborted){status='中断';return controller.signal.reason==='force-stop'?{cancelled:true,forced:true}:{cancelled:true}}
      status=result.cancelled?'已取消':result.error||result.failed?'失败':'成功'
      return automatic.has(controller)?{...result,autoApproved:true}:result
    }finally{
      active.delete(controller)
      automatic.delete(controller)
      finish.run(controller.signal.aborted?'中断':status,id)
      trim.run('进行中')
    }
  }
  return {guard,change,codeMode,snapshot,flags}
}
