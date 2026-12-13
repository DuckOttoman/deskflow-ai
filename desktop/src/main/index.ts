import { app, BrowserWindow, dialog, ipcMain, protocol, session } from 'electron'
import { join, resolve } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import type { Server } from 'node:http'
import { openProfiles } from './profiles'
import { bindWorkspace } from './workspace'

const root = resolve(__dirname, '../../..')
const profile = join(root, 'desktop', '.profile')
mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setAppUserModelId('Deskflow.Desktop')
protocol.registerSchemesAsPrivileged([{
  scheme: 'deskflow',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
}])

let win: BrowserWindow | undefined
let server: Server | undefined

async function start() {
  const env = join(root, '.env')
  if (existsSync(env)) process.loadEnvFile(env)
  // Load the same adapters and static file allowlist as the web edition.
  const backend = await import(pathToFileURL(join(root, 'server.mjs')).href)
  const models = await import(pathToFileURL(join(root, 'model-registry.mjs')).href)
  const base = await models.loadModelRegistry() ?? models.modelRegistry({
    models: Object.entries(backend.featured).map(([id, model]) => ({
      id, mode:'chat', source:'cloud', provider:'NVIDIA', protocol:'openai-chat',
      endpoint:'https://integrate.api.nvidia.com/v1/chat/completions',
      label:String(model).split('/').pop(), model, keyEnv:'NVIDIA_API_KEY'
    }))
  })
  const profiles = await openProfiles(join(profile, 'deskflow.sqlite'), base, models.modelRegistry)
  app.once('will-quit', profiles.close)
  const local: Server = backend.createDeskflowServer({registry:profiles.registry})
  server = local
  local.listen(0, '127.0.0.1')
  await once(local, 'listening')
  const address = local.address()
  if (!address || typeof address === 'string') throw new Error('Local service unavailable')
  const origin = 'http://127.0.0.1:' + address.port
  const renderer = join(__dirname, '../renderer')
  protocol.handle('deskflow', async request => {
    const url = new URL(request.url)
    const path = url.pathname
    if (url.host !== 'app' || !['GET', 'POST'].includes(request.method)) return new Response(null, {status:403})
    if (path === '/desktop.js' || path === '/index.css' || path === '/assistant-atlas.png') {
      return new Response(await readFile(join(renderer, path.slice(1))), {
        headers: { 'Content-Type': path.endsWith('.png') ? 'image/png' : path.endsWith('.js') ? 'text/javascript' : 'text/css' }
      })
    }
    const post = request.method === 'POST'
    if (post && !path.startsWith('/api/')) return new Response(null, {status:403})
    const response = await fetch(origin + path + url.search, {
      method: request.method, signal: request.signal,
      headers: post ? {'Content-Type':'application/json'} : {},
      body: post ? await request.arrayBuffer() : undefined
    })
    if (path !== '/' && path !== '/index.html') return response
    const html = (await response.text())
      .replace('<script src="model-settings.js">','<script src="agent-runner.js"></script><script src="model-settings.js">')
      .replace('</head>', '<link rel="stylesheet" href="/index.css"></head>')
      .replace('</body>', '<script src="/weixin.js"></script><script type="module" src="/desktop.js"></script></body>')
    return new Response(html, {headers:{'Content-Type':'text/html; charset=utf-8'}})
  })

  session.defaultSession.setPermissionRequestHandler((_web, _permission, callback) => callback(false))
  const window = new BrowserWindow({
    width: 1360, height: 900, minWidth: 880, minHeight: 640,
    frame: false, show: false, backgroundColor: '#14201e', title: '栖序 Desktop',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  win = window
  profiles.bind(window)
  app.once('will-quit',bindWorkspace(window,join(profile,'deskflow.sqlite')))
  const web = window.webContents
  web.setWindowOpenHandler(() => ({action:'deny'}))
  web.on('will-navigate', event => event.preventDefault())
  ipcMain.on('window:minimize', () => window.minimize())
  ipcMain.on('window:maximize', () => window.isMaximized() ? window.unmaximize() : window.maximize())
  ipcMain.on('window:close', () => window.close())
  window.on('maximize', () => web.send('window:state', true))
  window.on('unmaximize', () => web.send('window:state', false))
  await window.loadURL('deskflow://app/')
  window.show()
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.show()
    win?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => server?.close())
  app.whenReady().then(start).catch(error => {
    console.error(error.name, error.code)
    dialog.showErrorBox('栖序启动失败', '请检查本地模型配置和客户端构建文件。')
    app.quit()
  })
}
