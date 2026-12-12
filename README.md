# 栖序 Deskflow

启动后可选择[经典工作台](http://127.0.0.1:8765/)或[新版创作空间](http://127.0.0.1:8765/workskop.html)。在同一浏览器和同一地址下，两种布局共享本地记录。切换前请等待当前任务完成，再刷新目标页面。

## 启动本地 NVIDIA 对话服务

需要 Node.js 20.6 或更新版本。服务仅监听本机，无需安装 npm 依赖。

```powershell
npm start
```

打开 http://127.0.0.1:8765/。启用真实对话时，由运行环境提供 `NVIDIA_API_KEY`，或在项目目录的本地 `.env` 文件中设置 `NVIDIA_API_KEY=你的密钥`，再运行 `node --env-file=.env server.mjs`。密钥仅由后端使用，`.env` 已加入 Git 忽略规则。
如果旧服务占用端口，可以先关闭旧服务，或用 `npm start -- --port 8766` 在备用端口启动。浏览器按端口分别保存本地对话与设置。
使用 NVIDIA 对话时，对话文字与文本附件摘录会发送给 NVIDIA。
直接双击 HTML 仍可打开 UI，但真实对话需要本地服务。
浏览器把文件页面和 HTTP 页面视为不同来源，两者使用各自的本地对话记录和设置。
原 Python 启动入口 `python server.py --prompt-key` 仍可用于回退。

网页端的「设置 → NVIDIA 对话模型」用于选择对话下拉列表和新对话的默认模型。
页面会尝试加载 NVIDIA 模型目录，失败时使用内置列表。勾选表示允许从界面发起调用，
各模型的实际可用性由 NVIDIA 和账号权限决定。网页不提供其他厂商的 API 密钥配置。

## 管理员配置模型

用 Node.js 启动服务。复制 `models.example.json` 为 `models.local.json`，替换示例模型名和端点，删除不需要的条目并同步调整 `defaults`。将 `keyEnv` 指定的密钥设在后端环境变量或本地 `.env` 中，改完重启。Git 会忽略这两个本地文件。

配置生效后，工作台只列出管理员配置且已提供所需密钥的模型，管理员可分别设置默认对话、图片和视频模型。图片和视频模式各自在有可用模型时显示。没有对话模型时，网页会显示未配置状态。设置页展示名称、来源和默认项，端点与密钥不会发送到网页。无管理员配置文件时，已有的 NVIDIA 对话服务仍可使用。

| 协议 | 用途 | 端点约定 |
| --- | --- | --- |
| `openai-chat` | 厂商或本地对话，以及提示词润色 | POST 完整的 Chat Completions URL，读取 `choices[0].message.content` |
| `deskflow-chat` | 复用同机已有的 Deskflow 对话服务 | 指向另一个端口的本机 `/api/chat`，模型 ID 使用该服务的模型 ID。上游若使用 NVIDIA 等云端模型，提示词仍会发送给其提供方。 |
| `openai-image` | GPT Image 风格文生图 | POST 完整的图片生成 URL，返回 `data[].url` 或 `data[].b64_json`。使用默认 1080P 档，横竖版实际尺寸为 1536×1024 或 1024×1536，支持方图。 |
| `ark-seedream` | 火山方舟 Seedream 5.5 文生图和参考图生成 | 支持单张 PNG/JPG，1080P 和 2K 档。按比例计算实际宽高。 |
| `ark-seedance` | 火山方舟 Seedance 2.5 文生视频和首帧生视频 | 后端提交任务并查询结果。支持单条 MP4 和 4–15 秒。使用首帧时按参考图自动适配比例。 |
| `meta-muse-image` | Meta Muse Image 文生图和参考图编辑 | 使用后端 `META_MODEL_API_KEY`。比例可选，实际分辨率由模型决定。有参考图时调用同源 `/images/edits`。 |
| `forge-txt2img` | 本地 Stable Diffusion Forge / Forge Neo 文生图和图生图 | 配置端点 `/sdapi/v1/txt2img`，有参考图时自动改走同一服务的 `/sdapi/v1/img2img`，重绘幅度默认 0.60。默认对话模型只转译文字，参考图交给 Forge。图片格式跟随 Forge。 |
| `dashscope-wan-image` | 通义万相 2.7 / 2.7 Pro 文生图和参考图编辑 | PNG，1K 或 2K，每次 1–4 张。万相 2.7 Pro 的纯文生图可选择 4K。 |
| `dashscope-wan-t2v` / `dashscope-wan-i2v` | 通义万相 2.7 文生视频和首帧生视频 | 单条 MP4，720P 或 1080P，2–15 秒。首帧生视频的比例跟随参考图。服务端以 15 秒间隔查询任务，等待超时时保留任务编号供查询。 |
| `media-json` | 厂商或本地图片、视频 | POST JSON，包含 `model`、`prompt`、`ratio`、`resolution`、`format`、`count`，视频附带 `seconds`，有参考图时附带 `referenceImage` 数据 URL。返回 `{"outputs":[{"url":"https://example.com/result.mp4"}]}`，图片也可返回 `b64_json`。 |

使用示例中的豆包模型时，在方舟账号开通相应模型权限，并在后端设置 `ARK_API_KEY`。Seedance 会返回可能过期的视频链接。媒体 URL 须可由当前浏览器访问。

使用通义万相时，把示例端点中的 `replace-with-workspace-id` 替换为实际百炼业务空间 ID，并在后端配置该地域的 `DASHSCOPE_API_KEY`。模型、业务空间端点和密钥选择同一地域。百炼结果链接有效期为 24 小时，可在过期前下载保存。

其他采用异步任务接口的厂商或本地工作流（如 ComfyUI），可在外部适配服务中完成提交与轮询，再使用 `media-json` 接入。

本地 Anima 示例使用 7861 端口。启动带 `--api` 的 Forge Neo，先在 Forge 页面选择 Anima 权重。示例中的 `active-checkpoint` 表示使用 Forge 已加载的权重，也可由管理员填写 Forge 识别的 checkpoint 名。要试用单个接入，可将 `anima-local` 条目加入现有 `models.local.json`，并按需要明确设为图片默认项。

标准 Forge 示例使用 7860 端口。两套服务都应监听 `127.0.0.1`，例如启动参数 `--api --server-name 127.0.0.1 --port 7860`。两套模型都可加入同一个图片菜单。

标准 Forge 示例启用 `forgeHires`，使用 Euler a、Automatic、23 步、CFG 5、重绘幅度 0.6 和 R-ESRGAN 4x+ Anime6B。第一阶段宽高取网页目标宽高除以 1.5 后就近对齐到 8 像素，高清修复以网页的原目标尺寸为准。

Forge 默认使用 Euler a 采样器。720P / 1080P 档按目标像素面积和比例计算宽高，并对齐到 64 像素。张数使用 Forge 的批大小。PNG、JPEG 或 WebP 由 Forge 的样本格式设置决定。完全本地的使用场景应将默认对话模型也指向本地服务，否则转译描述会发给该对话模型所属的云端服务。

每批 Forge 图片生成完成后，Deskflow 调用 Forge 自带的卸载接口释放模型缓存。同一端点的新任务会等待本次请求完成；清理失败时会保留图片，并在下次生成前重试。卸载后可能需要重新加载权重，普通 Forge 版本也可能将模型保留在系统内存。
