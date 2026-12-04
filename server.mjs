import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = dirname(fileURLToPath(import.meta.url));
const iconDirectory = join(root, 'model-icons');
const nvidiaBase = 'https://integrate.api.nvidia.com/v1';
const featured = {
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
  'index.html', 'valley.webp', 'studio.css', 'themes.css', 'composer.css',
  'assets.css', 'conversations.css', 'themes.js', 'composer.js', 'presets.js',
  'library.js', 'assets.js', 'conversations.js', 'nvidia-chat.js', 'model-settings.js',
]);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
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

async function readJson(request) {
  const length = Number(request.headers['content-length']);
  if (!Number.isSafeInteger(length) || length < 1 || length > maxRequest) {
    request.resume();
    throw new Error('Invalid body length');
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function chatMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 21 ||
      messages.at(-1)?.role !== 'user') return null;
  if (!messages.every(message =>
    ['user', 'assistant'].includes(message?.role) &&
    typeof message.content === 'string' && message.content.length >= 1 &&
    [...message.content].length <= 12000
  )) return null;
  return messages.map(({ role, content }) => ({ role, content }));
}

async function serveAsset(response, path) {
  const name = path.slice(1) || 'index.html';
  const isIcon = /^model-icons\/[^/\\]+\.svg$/.test(name);
  const missing = () => send(response, 404, { error: '页面不存在。' });
  if (!publicFiles.has(name) && !isIcon) return missing();
  const file = join(root, name);
  try {
    const resolved = await realpath(file);
    if (dirname(resolved) !== (isIcon ? iconDirectory : root)) return missing();
    send(response, 200, await readFile(resolved), mimeTypes[extname(name)]);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) return missing();
    throw error;
  }
}

export function createDeskflowServer({ apiKey = '', fetchNvidia = globalThis.fetch } = {}) {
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

  async function handleChat(request, response) {
    if (!apiKey) return send(response, 503, { error: '本地服务未配置 NVIDIA API 密钥。' });
    const type = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') return send(response, 415, { error: '请选择 JSON 请求格式。' });

    let payload;
    try {
      payload = await readJson(request);
    } catch {
      return send(response, 400, { error: '模型或消息格式无效，请缩短输入后重试。' });
    }
    const messages = chatMessages(payload?.messages);
    const key = payload?.model;
    let model;
    if (messages && typeof key === 'string') {
      if (Object.hasOwn(featured, key)) model = featured[key];
      else if (/^[\w.-]+\/[\w.-]+$/.test(key) && (await getCatalog()).models.includes(key)) model = key;
    }
    if (!model) return send(response, 400, { error: '模型或消息格式无效，请缩短输入后重试。' });

    const options = { model, messages, max_tokens: 2048, temperature: 0.4, stream: false };
    if (model === featured.nemotron) options.chat_template_kwargs = { enable_thinking: false };
    let upstream;
    try {
      upstream = await nvidia('/chat/completions', 75000, {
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
    send(response, 200, { answer: content.trim(), model });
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
        return send(response, 404, { error: '接口不存在。' });
      }
      if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET, POST');
        return send(response, 405, { error: '请求方法不受支持。' });
      }
      if (path === '/api/chat/status') {
        return send(response, 200, { configured: Boolean(apiKey), models: Object.keys(featured) });
      }
      if (path === '/api/chat/models') {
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
  const server = createDeskflowServer({ apiKey: process.env.NVIDIA_API_KEY?.trim() });
  server.listen(port, '127.0.0.1', () => console.log(`Deskflow: http://127.0.0.1:${port}/`));
}
