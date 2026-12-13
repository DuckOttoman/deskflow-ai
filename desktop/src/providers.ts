// Each preset is editable. Never infer a credential from a provider name.
export type Template=[string,string,string,string,string?]
const chat=(provider:string,host:string,path='/v1/chat/completions'):Template=>
  [provider,'openai-chat',provider,'https://'+host+path]
const local=(name:string,port:number):Template=>[name,'openai-chat',name,'http://127.0.0.1:'+port+'/v1/chat/completions']
export const chatProviders:Template[]=[
  chat('Gemini','generativelanguage.googleapis.com','/v1beta/openai/chat/completions'),
  ['OpenAI','openai-v1','OpenAI','https://api.openai.com/v1/chat/completions'],
  ['Codex Subscription','codex-cli','Codex Subscription','codex-cli://account/','default'],
  chat('Anthropic','api.anthropic.com'),
  chat('Grok','api.x.ai'),
  chat('ModelArk','ark.cn-beijing.volces.com','/api/v3/chat/completions'),
  chat('Qwen','dashscope.aliyuncs.com','/compatible-mode/v1/chat/completions'),
  chat('Z.ai','api.z.ai','/api/paas/v4/chat/completions'),
  chat('Moonshot','api.moonshot.cn'),
  chat('MiniMax','api.minimaxi.com'),
  chat('DeepSeek','api.deepseek.com'),
  chat('SambaNova','api.sambanova.ai'),
  chat('Mistral','api.mistral.ai'),
  chat('OpenRouter','openrouter.ai','/api/v1/chat/completions'),
  chat('AWS Bedrock','bedrock-runtime.us-east-1.amazonaws.com','/openai/v1/chat/completions'),
  ['AWS Bedrock Converse','bedrock-converse','AWS Bedrock Converse','https://bedrock-runtime.us-east-1.amazonaws.com/'],
  ['Azure','azure-openai','Azure',''],
  chat('Ernie','qianfan.baidubce.com','/v2/chat/completions'),
  chat('OrcaRouter','api.orcarouter.ai'),
  chat('Meta','api.llama.com','/compat/v1/chat/completions'),
  chat('Nebius Token Factory','api.tokenfactory.nebius.com'),
  chat('Ant Ling','api.ant-ling.com'),
  ['自定义配置','openai-chat','自定义配置',''],
  local('Ollama',11434),local('vLLM',8000),local('SGLang',30000),local('LM Studio',1234),local('LLaMA.cpp',8080),
  ['Copilot','copilot-cli','Copilot','copilot-cli://account/','default'],
  chat('NVIDIA','integrate.api.nvidia.com'),
  ['本地对话桥接','deskflow-chat','Deskflow','http://127.0.0.1:8765/api/chat']
]
export const help:Record<string,string>={
  'Codex Subscription':'使用本机 Codex CLI 已登录的账号。先完成 codex login，模型填 default 可使用 CLI 默认模型。调用会消耗账号额度。',
  Copilot:'使用 GitHub Copilot CLI 已登录的账号。请先安装并登录最新版 CLI，填 default 使用默认模型。调用会消耗账号额度。',
  'AWS Bedrock':'使用 Bedrock API Key。将地址中的 us-east-1 改为实际区域，填写支持 Chat Completions 的模型 ID。',
  'AWS Bedrock Converse':'使用 Bedrock API Key。填写区域服务根地址，将根据模型 ID 自动拼接 Converse 路径。回复整段返回。',
  Azure:'填写部署名称和完整地址 https://资源名.openai.azure.com/openai/v1/chat/completions，使用资源 API Key。',
  '自定义配置':'填写兼容 OpenAI Chat Completions 的完整接口地址。可自行指定供应商。',
  ModelArk:'填写火山方舟模型 ID 或推理接入点 ID。默认北京区域，可改成其他区域。',
  Anthropic:'使用 Anthropic 的 OpenAI 兼容接口和 Claude API Key。',
  Qwen:'默认百炼北京区域。国际站或专属套餐请改用对应接口地址。',
  Meta:'填写 Llama API 的兼容接口地址，或使用提供 Meta 模型的兼容网关。'
}
