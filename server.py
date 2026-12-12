"""Serve Deskflow locally and forward supported chat requests to NVIDIA NIM."""
import argparse
import getpass
import json
import mimetypes
import os
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parent
ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
CATALOG_ENDPOINT = "https://integrate.api.nvidia.com/v1/models"
MODELS = {
    "nemotron": "nvidia/nemotron-3.5-lightning-30b-a3b",
    "deepseek": "deepseek-ai/deepseek-v4-flash",
    "deepseek-v41": "deepseek-ai/deepseek-v4.1-flash",
    "kimi": "moonshotai/kimi-k3.1-pro",
    "glm": "z-ai/glm-5.3-flash",
    "gpt": "openai/gpt-oss-20b",
    "muse": "meta/muse-glimmer-30b",
    "qwen": "qwen/qwen3.5-122b-a10b",
}
PUBLIC_FILES = {
    "index.html", "valley.webp", "studio.css", "themes.css", "composer.css",
    "assets.css", "conversations.css", "themes.js", "composer.js",
    "presets.js", "library.js", "assets.js", "conversations.js", "nvidia-chat.js", "model-settings.js",
}
MAX_REQUEST = 192 * 1024


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def get_catalog(server):
    if time.monotonic() < server.catalog_until:
        return server.model_catalog, server.catalog_available
    ids = []
    available = False
    if server.api_key:
        request = Request(CATALOG_ENDPOINT, headers={
            "Authorization": "Bearer " + server.api_key, "Accept": "application/json"
        })
        try:
            with build_opener(NoRedirect()).open(request, timeout=8) as response:
                payload = json.load(response)
            for entry in payload.get("data", []):
                name = entry.get("id", "")
                capability = entry.get("type") or entry.get("object") or ""
                if (
                    isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", name)
                    and not re.search(r"embedding|embed-|rerank|reward|content-safety|whisper|tts|diffusion|guard|vision-parse|speech|text-to-image|audio|qwen-image|embedqa|detector|nvclip|riva-translate|gliner", name, re.I)
                    and capability not in {"embedding", "rerank", "image", "audio"}
                ):
                    ids.append(name)
            available = True
        except (HTTPError, URLError, TimeoutError, ValueError, TypeError, AttributeError):
            pass
    server.model_catalog = sorted(set(ids))
    server.catalog_available = available
    server.catalog_until = time.monotonic() + (600 if available else 30)
    return server.model_catalog, available


def completion(key, model, messages, stream_handler=None):
    options = {
        "model": model, "messages": messages, "max_tokens": 2048,
        "temperature": 0.4, "stream": stream_handler is not None,
    }
    if model == MODELS["nemotron"]:
        options["chat_template_kwargs"] = {"enable_thinking": False}
    data = json.dumps(options).encode()
    request = Request(ENDPOINT, data=data, headers={
        "Authorization": "Bearer " + key, "Content-Type": "application/json",
        "Accept": "text/event-stream" if stream_handler else "application/json",
    })
    with build_opener(NoRedirect()).open(request, timeout=75) as response:
        if stream_handler and response.headers.get_content_type() == "text/event-stream":
            stream_handler.send_response(200)
            stream_handler.send_header("Content-Type", "text/event-stream; charset=utf-8")
            stream_handler.send_header("Cache-Control", "no-store")
            stream_handler.end_headers()
            try:
                for line in response:
                    stream_handler.wfile.write(line)
                    stream_handler.wfile.flush()
            except OSError:
                pass
            return None
        payload = json.load(response)
    choices = payload.get("choices") or []
    content = choices[0].get("message", {}).get("content") if choices else None
    if not isinstance(content, str) or not content.strip():
        raise ValueError("模型返回了空正文，可换一个模型或缩短问题。")
    return content.strip()


class Handler(BaseHTTPRequestHandler):
    def send_bytes(self, code, content, mime):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(content)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_json(self, code, result):
        self.send_bytes(code, json.dumps(result, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def local_request(self):
        port = self.server.server_port
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (not origin or origin in {"http://" + host for host in hosts})

    def do_GET(self):
        if not self.local_request():
            self.send_json(403, {"error": "只允许本机访问。"})
            return
        path = unquote(urlsplit(self.path).path).lstrip("/") or "index.html"
        if path in ("workskop.html", "workshop.html"):
            self.send_response(302)
            self.send_header("Location", "/")
            self.end_headers()
            return
        if path == "api/chat/status":
            self.send_json(200, {"configured": bool(self.server.api_key), "models": list(MODELS)})
            return
        if path == "api/chat/models":
            catalog, available = get_catalog(self.server)
            self.send_json(200, {"featured": MODELS, "models": catalog, "live": available})
            return
        candidate = ROOT / path
        public_icon = (
            candidate.parent == ROOT / "model-icons"
            and candidate.suffix == ".svg" and candidate.resolve().parent == ROOT / "model-icons"
        )
        if not (path in PUBLIC_FILES or public_icon) or not candidate.is_file():
            self.send_json(404, {"error": "页面不存在。"})
            return
        mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if mime.startswith("text/") or mime.endswith("javascript"):
            mime += "; charset=utf-8"
        self.send_bytes(200, candidate.read_bytes(), mime)

    def do_POST(self):
        if not self.local_request():
            self.send_json(403, {"error": "只允许本机访问。"})
            return
        if urlsplit(self.path).path != "/api/chat":
            self.send_json(404, {"error": "接口不存在。"})
            return
        if not self.server.api_key:
            self.send_json(503, {"error": "本地服务未配置 NVIDIA API 密钥。"})
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json(415, {"error": "请选择 JSON 请求格式。"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_REQUEST:
                raise ValueError()
            payload = json.loads(self.rfile.read(length))
            model_key = payload["model"]
            if not isinstance(model_key, str):
                raise ValueError()
            model = MODELS.get(model_key)
            if model is None and model_key in get_catalog(self.server)[0]:
                model = model_key
            messages = payload["messages"]
            if not model or not isinstance(messages, list) or not 1 <= len(messages) <= 21:
                raise ValueError()
            if any(
                not isinstance(message, dict) or message.get("role") not in {"user", "assistant"}
                or not isinstance(message.get("content"), str) or not 0 < len(message["content"]) <= 12000
                for message in messages
            ) or messages[-1]["role"] != "user":
                raise ValueError()
            messages = [{"role": m["role"], "content": m["content"]} for m in messages]
        except (TypeError, KeyError, ValueError):
            self.send_json(400, {"error": "模型或消息格式无效，请缩短输入后重试。"})
            return
        try:
            answer = completion(self.server.api_key, model, messages, self if payload.get("stream") is True else None)
            if answer is None:
                return
            self.send_json(200, {"answer": answer, "model": model})
        except HTTPError as error:
            messages = {
                401: "NVIDIA 拒绝了密钥，请检查密钥是否有效。",
                403: "当前密钥无权调用这个 NVIDIA 模型。",
                404: "NVIDIA 当前找不到该模型端点（HTTP 404）。",
                410: "NVIDIA 当前不再提供此调用端点（HTTP 410）。请尝试同系列的其他版本。",
                503: "NVIDIA 的这个模型服务暂时不可用（HTTP 503），可稍后重试。",
                429: "NVIDIA 请求频率或额度受限，请稍后重试。",
            }
            self.send_json(502, {"error": messages.get(error.code, f"NVIDIA 返回错误（HTTP {error.code}）。")})
        except (URLError, TimeoutError):
            self.send_json(502, {"error": "本地服务未能连接 NVIDIA，或等待回复超时。"})
        except (ValueError, TypeError, AttributeError):
            self.send_json(502, {"error": "NVIDIA 未返回可显示的正文，请换一个模型重试。"})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--prompt-key", action="store_true", help="Read the key without echoing it")
    parser.add_argument("--smoke", action="store_true", help="Verify a short NVIDIA reply before serving")
    args = parser.parse_args()
    key = os.getenv("NVIDIA_API_KEY", "").strip()
    if args.prompt_key and not key:
        key = getpass.getpass("NVIDIA API key (hidden): ").strip()
    if args.smoke:
        try:
            print("NVIDIA reply:", completion(key, MODELS["nemotron"], [
                {"role": "user", "content": "请用一句中文介绍生成图像检测，并保持在 45 字以内。"}
            ]), flush=True)
        except HTTPError as error:
            print(f"NVIDIA smoke test: HTTP {error.code}", flush=True)
        except (URLError, TimeoutError, ValueError):
            print("NVIDIA smoke test: no usable reply", flush=True)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.api_key = key
        server.model_catalog = []
        server.catalog_until = 0
        server.catalog_available = False
        print(f"Deskflow: http://127.0.0.1:{args.port}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
