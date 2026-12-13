import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadModelRegistry, reasoningOptions, reasoningLevels, callModel, chatCompletion, generateModel, generationBody, mediaOutputs, translateForgePrompt } from './model-registry.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const iconDirectory = join(root, 'model-icons');
const nvidiaBase = 'https://integrate.api.nvidia.com/v1';
export const featured = {
  nemotron: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  deepseek: 'deepseek-ai/deepseek-v4-flash',
  'deepseek-v41': 'deepseek-ai/deepseek-v4.1-flash',
  kimi: 'moonshotai/kimi-k3.1-pro',
  glm: 'z-ai/glm-5.3-flash',
  gpt: 'openai/gpt-oss-20b',
  muse: 'meta/muse-glimmer-30b',
  qwen: 'qwen/qwen3.5-122b-a10b',
};
const publicFiles = new Set([
  'languages.js', 'locale.js', 'index.html', 'valley.webp', 'studio.css', 'themes.css', 'composer.css',
  'assets.css', 'conversations.css', 'themes.js', 'composer.js', 'presets.js',
  'agent-workflows.js', 'vendor/js-yaml.min.js', 'skill-files.js', 'skill-import.js', 'portal-workflows.js', 'workflow-editor.js', 'code-view.js', 'vendor/prism.min.js', 'vendor/markdown-it.min.js', 'vendor/katex.min.js', 'vendor/texmath.js',
  'library.js', 'assets.js', 'conversations.js', 'nvidia-chat.js', 'model-settings.js', 'agent-runner.js', 'weixin.js',
]);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const upstreamErrors = {
  401: 'NVIDIA 拒绝了密钥，请检查密钥是否有效。',
  403: '当前密钥无权调用这个 NVIDIA 模型。',
  404: 'NVIDIA 当前找不到该模型端点（HTTP 404）。',
  410: 'NVIDIA 当前不再提供此调用端点（HTTP 410）。请尝试同系列的其他版本。',
  429: 'NVIDIA 请求频率或额度受限，请稍后重试。',
  503: 'NVIDIA 的这个模型服务暂时不可用（HTTP 503），可稍后重试。',
};
const maxRequest = 192 * 1024;

function send(response, status, body, type = 'application/json; charset=utf-8') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(data);
}

async function readJson(request, limit = maxRequest) {
  const length = Number(request.headers['content-length']);
  if (!Number.isSafeInteger(length) || length < 1 || length > limit) {
    request.resume();
    throw new Error('Invalid body length');
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function chatMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > (messages[0]?.role === "system" ? 202 : 201) ||
      messages.at(-1)?.role !== 'user') return null;
  if (!messages.every((message,index) =>
    (['user', 'assistant'].includes(message?.role) || (index === 0 && message?.role === 'system' && message.content?.length <= 6000)) &&
    typeof message.content === 'string' && message.content.length >= 1 &&
    message.content.length <= 64000
  )) return null;
  if (messages.reduce((sum, item) => sum + item.content.length, 0) > 384000) return null;
  return messages.map(({ role, content }) => ({ role, content }));
}

async function serveAsset(response, path) {
  if (path === '/workskop.html' || path === '/workshop.html') {
    response.writeHead(302, { Location: '/' });
    return response.end();
  }
  const name = path.slice(1) || 'index.html';
  const isIcon = name==='model-icons/sglang.png'||/^model-icons\/[^/\\]+\.svg$/.test(name);
  const missing = () => send(response, 404, { error: '页面不存在。' });
  if (!publicFiles.has(name) && !isIcon) return missing();
  const file = join(root, name);
  try {
    const resolved = await realpath(file);
    if (dirname(resolved) !== (isIcon ? iconDirectory : name.startsWith('vendor/') ? join(root, 'vendor') : root)) return missing();
    send(response, 200, await readFile(resolved), mimeTypes[extname(name)]);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) return missing();
    throw error;
  }
}

export function createDeskflowServer({ apiKey = '', fetchNvidia = globalThis.fetch, registry = null, fetchModel = globalThis.fetch } = {}) {
  const activeGenerations = new Map();
  const activeForgeEndpoints = new Set();
  const pendingForgeCleanup = new Set();

  async function clearForgeMemory(entry) {
    const progressUrl = new URL('progress?skip_current_image=true', entry.endpoint);
    const progress = await callModel({ ...entry, endpoint: progressUrl.href }, undefined, fetchModel, AbortSignal.timeout(3000));
    if (progress?.state?.job_count > 0) throw new Error('Forge 正在处理其他任务。');
    const unloadUrl = new URL('unload-checkpoint', entry.endpoint);
    await callModel({ ...entry, endpoint: unloadUrl.href }, {}, fetchModel, AbortSignal.timeout(30000));
  }
  let catalog = { models: [], live: false };
  let expires = 0;
  let pendingCatalog;

  function nvidia(path, timeout, options = {}) {
    return fetchNvidia(nvidiaBase + path, {
      method: options.method,
      body: options.body,
      headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json', ...options.headers },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeout),
    });
  }

  async function refreshCatalog() {
    let next = { models: [], live: false };
    try {
      const response = await nvidia('/models', 8000);
      if (response.ok) {
        const { data } = await response.json();
        if (Array.isArray(data)) {
          const ignored = /embedding|embed-|rerank|reward|content-safety|whisper|tts|diffusion|guard|vision-parse|speech|text-to-image|audio|qwen-image|embedqa|detector|nvclip|riva-translate|gliner/i;
          const models = data.filter(entry =>
            typeof entry?.id === 'string' && /^[\w.-]+\/[\w.-]+$/.test(entry.id) &&
            !ignored.test(entry.id) && !['embedding', 'rerank', 'image', 'audio'].includes(entry.type || entry.object)
          ).map(entry => entry.id);
          next = { models: [...new Set(models)].sort(), live: true };
        }
      } else {
        await response.body?.cancel();
      }
    } catch {
      // The frontend can use its built-in model list while NVIDIA is unavailable.
    }
    catalog = next;
    expires = performance.now() + (next.live ? 600000 : 30000);
    return catalog;
  }

  function getCatalog() {
    if (!apiKey || performance.now() < expires) return catalog;
    pendingCatalog ??= refreshCatalog().finally(() => { pendingCatalog = undefined; });
    return pendingCatalog;
  }

  async function streamChat(response, entry, body, fetchUpstream) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300000);
    const abort = () => controller.abort();
    response.once('close', abort);
    let connected=false;
    try {
      const upstream = await fetchUpstream(entry.endpoint, {
        method: 'POST', redirect: 'manual', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream',
          ...(entry.key ? { Authorization: 'Bearer ' + entry.key } : {}) },
        body: JSON.stringify({...body, stream:true})
      });
      connected=true;
      if (!upstream.ok) {
        await upstream.body?.cancel();
        return send(response, 502, {error:'模型服务返回 HTTP ' + upstream.status,retryable:[502,503,504].includes(upstream.status)});
      }
      if (!upstream.headers.get('content-type')?.includes('text/event-stream')) {
        const data = await upstream.json();
        const answer = data.answer ?? data.choices?.[0]?.message?.content;
        if (!answer?.trim()) throw new Error();
        return send(response, 200, {answer,truncated:!!data.truncated||data.choices?.[0]?.finish_reason==="length"});
      }
      response.writeHead(200, {'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store'});
      response.flushHeaders();
      for await (const chunk of upstream.body) {
        timer.refresh();
        if (!response.write(chunk)) await once(response,'drain',{signal:controller.signal});
      }
      response.end();
    } catch (failure) {
      if (!response.destroyed && !response.headersSent) {
        const code=failure?.cause?.code||failure?.code;
        const reason={
          UND_ERR_CONNECT_TIMEOUT:'连接模型服务超时。',ETIMEDOUT:'模型服务响应超时。',
          EAI_AGAIN:'模型服务域名解析暂时失败。',ENOTFOUND:'无法解析模型服务域名，请检查网络和服务地址。',
          ECONNREFUSED:'模型服务拒绝连接，请检查服务地址和运行状态。',
          ECONNRESET:'模型服务连接被重置。',UND_ERR_SOCKET:'模型服务连接意外关闭。',
          UND_ERR_HEADERS_TIMEOUT:'等待模型服务响应超时。'
        };
        const error=controller.signal.aborted?'等待模型回复超时。':Object.hasOwn(reason,code)?reason[code]:
          connected?'模型服务没有返回有效正文。':'无法连接模型服务，请检查网络和服务地址。';
        const retryable=!controller.signal.aborted&&['UND_ERR_CONNECT_TIMEOUT','ETIMEDOUT','EAI_AGAIN','ECONNRESET','UND_ERR_SOCKET','UND_ERR_HEADERS_TIMEOUT'].includes(code);
        return send(response,502,{error,retryable});
      }
      response.destroy();
    } finally {
      clearTimeout(timer);
      response.off('close',abort);
    }
  }

  async function handleChat(request, response) {
    if (!apiKey && !registry) return send(response, 503, { error: '本地服务未配置 NVIDIA API 密钥。' });
    const type = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') return send(response, 415, { error: '请选择 JSON 请求格式。' });

    let payload;
    try {
      payload = await readJson(request, 3 * 1024 * 1024);
    } catch {
      return send(response, 400, { error: '模型或消息格式无效，请缩短输入后重试。' });
    }
    const messages = chatMessages(payload?.messages);
    const key = payload?.model;
    const maxTokens=payload?.max_tokens===undefined?262144:payload.max_tokens;
    if(!Number.isSafeInteger(maxTokens)||maxTokens<1||maxTokens>262144){
      return send(response,400,{error:'输出上限须为 1 至 262144 的整数。'});
    }
    const effort = payload?.reasoning_effort;
    if (effort !== undefined && !reasoningLevels(registry?.entries.get(key)).includes(effort)) {
      return send(response, 400, { error: '当前模型不支持所选的推理强度。' });
    }
    if (registry) {
      const entry = registry.entries.get(key);
      if (!messages || entry?.mode !== 'chat') return send(response, 400, { error: '对话模型或消息格式无效。' });
      if (payload.stream === true) {
        if (entry.keyEnv && !entry.key) return send(response,503,{error:'模型缺少密钥。'});
        const options = {max_tokens:maxTokens,...reasoningOptions(entry,effort)};
        return streamChat(response, entry, {model:entry.model,messages,...options}, entry.chatRequest??fetchModel);
      }
      try {
        const {answer:content,truncated} = await chatCompletion(entry, messages, fetchModel, effort,maxTokens);
        if (typeof content !== 'string' || !content.trim()) throw new Error('模型未返回可显示的正文。');
        return send(response, 200, { answer: content.trim(), truncated, model: entry.id });
      } catch (error) {
        return send(response, 502, { error: error.message });
      }
    }
    let model;
    if (messages && typeof key === 'string') {
      if (Object.hasOwn(featured, key)) model = featured[key];
      else if (/^[\w.-]+\/[\w.-]+$/.test(key) && (await getCatalog()).models.includes(key)) model = key;
    }
    if (!model) return send(response, 400, { error: '模型或消息格式无效，请缩短输入后重试。' });

    const options = { model, messages, max_tokens: maxTokens, temperature: 0.4, stream: false };
    if (model === featured.nemotron) options.chat_template_kwargs = { enable_thinking: false };
    if (payload.stream === true) {
      return streamChat(response,{endpoint:nvidiaBase+'/chat/completions',key:apiKey},options,fetchNvidia);
    }
    let upstream;
    try {
      upstream = await nvidia('/chat/completions', maxTokens>2048?900000:75000, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      });
    } catch {
      return send(response, 502, { error: '本地服务未能连接 NVIDIA，或等待回复超时。' });
    }
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      const error = upstreamErrors[upstream.status] ?? `NVIDIA 返回错误（HTTP ${upstream.status}）。`;
      return send(response, 502, { error });
    }
    const result = await upstream.json().catch(() => null);
    const content = result?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      return send(response, 502, { error: 'NVIDIA 未返回可显示的正文，请换一个模型重试。' });
    }
    send(response, 200, { answer: content.trim(), truncated:result.choices[0].finish_reason==="length", model });
  }

  async function handleGeneration(request, response, mode) {
    if (!registry) return send(response, 503, { error: '管理员尚未配置生成模型。' });
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
      return send(response, 415, { error: '请选择 JSON 请求格式。' });
    }
    let entry, payload, body;
    try {
      payload = await readJson(request, 17 * 1024 * 1024);
      entry = registry.entries.get(payload?.model);
      const prompt = payload?.prompt;
      const reference = payload?.referenceImage;
      if (payload?.taskId !== undefined && (typeof payload.taskId !== 'string' || !/^[\w-]{1,100}$/.test(payload.taskId))) {
        throw new Error('任务编号无效。');
      }
      if (entry?.mode !== mode || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000 ||
          (reference !== undefined && (typeof reference !== 'string' ||
            !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(reference)))) {
        throw new Error('模型、提示词或参考图无效。');
      }
      body = generationBody(entry, prompt.trim(), payload.options, reference);
      if (!body) throw new Error('生成参数无效。');
    } catch (error) {
      return send(response, 400, { error: error instanceof SyntaxError ? '请求格式无效。' : error.message });
    }
    const taskId = payload.taskId;
    const forge = entry.protocol === 'forge-txt2img';
    const forgeHost = forge ? new URL(entry.endpoint).origin : null;
    if ((taskId && activeGenerations.has(taskId)) || (forge && activeForgeEndpoints.has(forgeHost))) {
      return send(response, 409, { error: '此生成任务或 Forge 服务已有任务运行。' });
    }
    const task = {
      entry, phase: forge ? 'translating' : 'generating', progress: 0,
      stage: body.init_images ? 'reference-redraw' : null, hires: Boolean(body.enable_hr),
    };
    if (taskId) activeGenerations.set(taskId, task);
    if (forge) activeForgeEndpoints.add(forgeHost);
    try {
      let translatedPrompt;
      if (forge) {
        if (entry.keyEnv && !entry.key) return send(response, 503, { error: 'Forge 尚未配置访问凭据。' });
        const translator = registry.entries.get(registry.publicCatalog.defaults.chat);
        if (!translator) return send(response, 503, { error: '请先配置默认对话模型，用于转译 Forge 生图提示词。' });
        if (pendingForgeCleanup.has(forgeHost)) {
          task.phase = 'cleaning';
          try {
            await clearForgeMemory(entry);
            pendingForgeCleanup.delete(forgeHost);
          } catch {
            return send(response, 503, { error: 'Forge 尚未完成上一批任务的缓存清理，请稍后重试。' });
          }
          task.phase = 'translating';
        }
        translatedPrompt = await translateForgePrompt(translator, body.prompt, fetchModel);
        body.prompt = translatedPrompt.positive;
        body.negative_prompt = translatedPrompt.negative;
      }
      task.phase = 'generating';
      const result = await generateModel(entry, body, fetchModel);
      let cleanupWarning;
      if (forge) {
        task.phase = 'cleaning';
        pendingForgeCleanup.add(forgeHost);
        try {
          await clearForgeMemory(entry);
          pendingForgeCleanup.delete(forgeHost);
        } catch {
          cleanupWarning = '图片已生成，Forge 缓存未能清理。下次生成前会重试。';
        }
      }
      const outputs = mediaOutputs(result, mode, payload.options.format);
      const dimensions = forge ? {
        width: body.hr_resize_x ?? body.width, height: body.hr_resize_y ?? body.height, sampler: body.sampler_name,
        ...(body.init_images ? { referenceRedraw: true, denoising: body.denoising_strength } : {}),
        ...(body.enable_hr ? {
          baseWidth: body.width, baseHeight: body.height, upscale: body.hr_scale,
          upscaler: body.hr_upscaler, denoising: body.denoising_strength,
        } : {}),
      } : undefined;
      return send(response, 200, { outputs, ...(translatedPrompt ? { translatedPrompt, dimensions } : {}),
        ...(cleanupWarning ? { cleanupWarning } : {}) });
    } catch (error) {
      return send(response, 502, { error: error.message });
    } finally {
      if (taskId) activeGenerations.delete(taskId);
      if (forge) activeForgeEndpoints.delete(forgeHost);
    }
  }

  async function handleGenerationProgress(response, taskId) {
    const task = activeGenerations.get(taskId);
    if (!task) return send(response, 404, { error: '没有正在运行的任务。' });
    if (task.entry.protocol !== 'forge-txt2img' || task.phase !== 'generating') {
      return send(response, 200, { phase: task.phase, progress: null });
    }
    try {
      const endpoint = new URL('progress?skip_current_image=true', task.entry.endpoint);
      const progress = await callModel({ ...task.entry, endpoint: endpoint.href }, undefined, fetchModel, AbortSignal.timeout(2000));
      if (typeof progress?.progress === 'number' && Number.isFinite(progress.progress)) {
        task.progress = Math.max(task.progress, Math.min(0.99, progress.progress));
      }
      if (task.hires && progress?.state?.job_count === 2) {
        const { job_no: job, sampling_step: step, sampling_steps: steps } = progress.state;
        if (job === 1) task.stage = 'redrawing';
        else if (job === 0 && task.stage !== 'redrawing') {
          if (steps > 0 && step >= steps - 1) task.stage = 'upscaling';
          else if (!task.stage) task.stage = 'sampling';
        }
      }
    } catch {
      // The timeline can keep the loading animation up while Forge is unavailable.
    }
    const phase = task.phase === 'generating' ? task.stage || task.phase : task.phase;
    return send(response, 200, { phase, progress: task.progress || null });
  }

  const server = createServer(async (request, response) => {
    const { host, origin } = request.headers;
    const { port } = server.address();
    if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(host) ||
        (origin && origin !== `http://${host}`)) {
      return send(response, 403, { error: '只允许本机访问。' });
    }
    let path;
    try {
      path = decodeURIComponent(request.url.split('?')[0]);
    } catch {
      return send(response, 400, { error: '请求路径无效。' });
    }
    try {
      if (request.method === 'POST') {
        if (path === '/api/chat') return await handleChat(request, response);
        if (path === '/api/generate/image') return await handleGeneration(request, response, 'image');
        if (path === '/api/generate/video') return await handleGeneration(request, response, 'video');
        return send(response, 404, { error: '接口不存在。' });
      }
      if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET, POST');
        return send(response, 405, { error: '请求方法不受支持。' });
      }
      if (path === '/api/chat/status') {
        const models = registry ? registry.publicCatalog.models.filter(row => row.mode === 'chat').map(row => row.id) : Object.keys(featured);
        return send(response, 200, { configured: registry ? models.length > 0 : Boolean(apiKey), models });
      }
      if (path === '/api/models') return send(response, 200, { managed: Boolean(registry), ...registry?.publicCatalog });
      const progress = /^\/api\/generate\/progress\/([\w-]{1,100})$/.exec(path);
      if (progress) return await handleGenerationProgress(response, progress[1]);
      if (path === '/api/chat/models') {
        if (registry) return send(response, 200, { featured: {}, models: [], live: false });
        return send(response, 200, { featured, ...await getCatalog() });
      }
      await serveAsset(response, path);
    } catch {
      if (!response.headersSent) send(response, 500, { error: '本地服务发生错误。' });
      else response.destroy();
    }
  });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '8765' } } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口须为 1–65535。');
  let registry;
  try { registry = await loadModelRegistry(); }
  catch { console.error('无法加载 models.local.json，请检查 JSON 格式及模型配置。'); process.exit(1); }
  const server = createDeskflowServer({ apiKey: process.env.NVIDIA_API_KEY?.trim(), registry });
  server.listen(port, '127.0.0.1', () => console.log(`Deskflow: http://127.0.0.1:${port}/`));
}
