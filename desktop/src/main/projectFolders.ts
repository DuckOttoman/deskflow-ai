import type { DatabaseSync } from 'node:sqlite'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, parse } from 'node:path'

export async function folderIdentity(path:string){
  if(!isAbsolute(path)||path.startsWith('\\\\')||parse(path).root===path||await realpath(path)!==path)
    throw Error('请选择本机项目子文件夹。')
  const info=await stat(path,{bigint:true})
  if(!info.isDirectory())throw Error('项目目录不可用')
  return [info.dev,info.ino,info.birthtimeNs].join(':')
}

export function projectFolders(db:DatabaseSync){
  db.exec('CREATE TABLE IF NOT EXISTS project_folders(conversation TEXT PRIMARY KEY,path TEXT NOT NULL,identity TEXT NOT NULL)')
  function key(id:string){
    if(!/^[a-zA-Z0-9_-]{1,128}$/.test(id)||typeof id!=='string')throw Error('无效的对话')
    return id
  }
  return {
    save(id:string,path:string,identity:string){
      db.prepare('INSERT OR REPLACE INTO project_folders VALUES (?,?,?)').run(key(id),path,identity)
    },
    forget(id:string){
      db.prepare('DELETE FROM project_folders WHERE conversation=?').run(key(id))
    },
    async restore(id:string){
      const row=db.prepare('SELECT path,identity FROM project_folders WHERE conversation=?').get(key(id))
      if(!row)return null
      const path=String(row.path)
      const identity=await folderIdentity(path)
      if(identity!==row.identity)throw Error('项目目录已变化')
      return {path,identity}
    }
  }
}
