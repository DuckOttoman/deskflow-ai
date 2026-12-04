# 栖序 Deskflow

## 启动本地 NVIDIA 对话服务

需要 Node.js 20.6 或更新版本。服务仅监听本机，无需安装 npm 依赖。

```powershell
npm start
```

打开 http://127.0.0.1:8765/。启用真实对话时，由运行环境提供 `NVIDIA_API_KEY`，或在项目目录的本地 `.env` 文件中设置 `NVIDIA_API_KEY=你的密钥`，再运行 `node --env-file=.env server.mjs`。密钥仅由后端使用，`.env` 已加入 Git 忽略规则。
如果旧服务占用端口，可以先关闭旧服务，或用 `npm start -- --port 8766` 在备用端口启动。浏览器按端口分别保存本地对话与设置。
对话文字与文本附件摘录会发送给 NVIDIA；图片和视频功能仍为演示。
直接双击 HTML 仍可打开 UI，但真实对话需要本地服务。
浏览器把文件页面和 HTTP 页面视为不同来源，两者使用各自的本地对话记录和设置。
原 Python 启动入口 `python server.py --prompt-key` 仍可用于回退。

网页端的「设置 → NVIDIA 对话模型」用于选择对话下拉列表和新对话的默认模型。
页面会尝试加载 NVIDIA 模型目录，失败时使用内置列表。勾选表示允许从界面发起调用，
各模型的实际可用性由 NVIDIA 和账号权限决定。网页不提供其他厂商的 API 密钥配置。
