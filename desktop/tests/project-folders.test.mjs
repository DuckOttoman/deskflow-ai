import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtemp,realpath,rename,mkdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {folderIdentity,projectFolders} from '../src/main/projectFolders.ts'

test('folder bindings survive database restart and reject replacements',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'deskflow-folders-')))
  let db=new DatabaseSync(join(root,'test.sqlite'))
  t.after(async()=>{db.close();await rm(root,{recursive:true,force:true})})
  const path=join(root,'test')
  await mkdir(path)
  const identity=await folderIdentity(path)
  projectFolders(db).save('one',path,identity)
  db.close()
  db=new DatabaseSync(join(root,'test.sqlite'))
  const folders=projectFolders(db)
  assert.deepEqual(await folders.restore('one'),{path,identity})
  assert.equal(await folders.restore('two'),null)
  await rename(path,join(root,'original'))
  await assert.rejects(folders.restore('one'))
  await mkdir(path)
  await assert.rejects(folders.restore('one'))
  folders.forget('one')
  assert.equal(await folders.restore('one'),null)
})
