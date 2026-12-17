"""Zhipu AI client with HTTP connection pooling, model fallback, and SSE streaming."""

from __future__ import annotations

import json
import time

import requests
from flask import Response, stream_with_context

from .config import (
    AI_CONNECTION_ERROR_MESSAGE,
    API_MAX_RETRIES,
    API_TIMEOUT,
    TEXT_GENERATION_API_KEY,
    ZHIPU_API_URL,
    detailed_logs_enabled,
    http_post,
    log_info,
    log_warn,
    rt,
)


def get_user_facing_ai_error(exc):
    """将底层网络异常转换为不泄露系统细节的用户提示。"""
    if isinstance(exc, requests.exceptions.Timeout):
        return "AI 服务响应超时，请稍后重试"
    if isinstance(exc, requests.exceptions.ConnectionError):
        return AI_CONNECTION_ERROR_MESSAGE
    return "AI 服务暂时不可用，请稍后重试"


def _call_zhipu_api(url, api_key, prompt, max_retries):
    """智谱 AI GLM-4 API 调用(智能降级策略)"""
    if detailed_logs_enabled():
        log_info('%s', "\n🤖 [AI调用] 开始调用智谱 API...")
        log_info('%s', f"   - Prompt长度: {len(prompt)} 字符")
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json"
    }

    model_priority = [
        {"name": "glm-4-air", "desc": "GLM-4-Air"},
        {"name": "glm-4-flash", "desc": "GLM-4-Flash"}
    ]

    last_error = None

    for model_info in model_priority:
        model_name = model_info["name"]

        if detailed_logs_enabled():
            log_info('%s', f"   🔄 尝试模型: {model_info['desc']}")
        payload = {
            "model": model_name,
            "messages": [{"role": "user", "content": prompt}],
            "max_tokens": 2500,  # 🔑 关键修复：增加到2500，允许AI输出完整内容
            "temperature": 0.7
        }

        for attempt in range(max_retries + 1):
            try:
                if detailed_logs_enabled() and attempt > 0:
                    log_info('%s', f"      ⏳ 第{attempt + 1}次重试...")
                response = http_post(url, headers=headers, json=payload, timeout=API_TIMEOUT)

                # 📊 记录配额信息（如果API返回）
                if detailed_logs_enabled():
                    rate_limit = response.headers.get('X-RateLimit-Limit', 'N/A')
                    rate_remaining = response.headers.get('X-RateLimit-Remaining', 'N/A')
                    rate_reset = response.headers.get('X-RateLimit-Reset', 'N/A')
                    if rate_limit != 'N/A':
                        log_info('%s', f"      📊 配额信息: 总额度={rate_limit}, 剩余={rate_remaining}, 重置时间={rate_reset}")
                response.raise_for_status()

                result = response.json()
                if 'choices' in result and len(result['choices']) > 0:
                    content = result['choices'][0]['message']['content']
                    if detailed_logs_enabled():
                        log_info('%s', f"   ✅ 成功! 使用模型: {model_name}")
                        log_info('%s', f"   - 响应长度: {len(content)} 字符\n")
                    return {
                        'success': True,
                        'content': content,
                        'error': None,
                        'model_used': model_name
                    }
                else:
                    last_error = '返回格式异常'
                    break

            except requests.exceptions.Timeout:
                last_error = f"{model_name} 超时"
                if detailed_logs_enabled():
                    log_warn('%s', f"      ❌ 超时: {last_error}")
                break

            except requests.exceptions.ConnectionError as e:
                last_error = get_user_facing_ai_error(e)
                if detailed_logs_enabled():
                    log_warn('%s', f"      ❌ 网络连接失败: {e!r}")
                break

            except requests.exceptions.HTTPError as e:
                status_code = e.response.status_code if hasattr(e, 'response') else 'Unknown'
                last_error = f"HTTP {status_code}"

                if detailed_logs_enabled():
                    log_warn('%s', f"      ❌ HTTP错误: {last_error}")
                if status_code in [401, 403, 429]:
                    break
                if attempt < max_retries:
                    time.sleep(1)
                continue

            except Exception as e:
                last_error = get_user_facing_ai_error(e)
                if detailed_logs_enabled():
                    log_warn('%s', f"      ❌ 异常: {e!r}")
                if attempt < max_retries:
                    time.sleep(1)
                continue

    if detailed_logs_enabled():
        log_warn('%s', f"   ❌ 所有模型调用失败: {last_error}\n")
    return {
        'success': False,
        'content': None,
        'error': last_error or '调用失败',
        'model_used': 'none'
    }

def _call_zhipu_api_stream(url, api_key, prompt):
    """智谱 AI GLM-4 API 流式调用(SSE生成器)"""
    if detailed_logs_enabled():
        log_info('%s', "\n🤖 [AI流式调用] 开始调用智谱 API...")
        log_info('%s', f"   - Prompt长度: {len(prompt)} 字符")
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json"
    }

    model_priority = [
        {"name": "glm-4-air", "desc": "GLM-4-Air"},
        {"name": "glm-4-flash", "desc": "GLM-4-Flash"}
    ]

    last_error = None

    for model_info in model_priority:
        model_name = model_info["name"]

        if detailed_logs_enabled():
            log_info('%s', f"   🔄 尝试模型: {model_info['desc']}")
        payload = {
            "model": model_name,
            "messages": [{"role": "user", "content": prompt}],
            "max_tokens": 2500,
            "temperature": 0.7,
            "stream": True  # 🔑 启用流式输出
        }

        try:
            response = http_post(url, headers=headers, json=payload, timeout=API_TIMEOUT, stream=True)
            response.raise_for_status()

            if detailed_logs_enabled():
                log_info('%s', f"   ✅ 流式连接建立! 使用模型: {model_name}")
            # 逐行读取SSE事件
            for line in response.iter_lines(decode_unicode=True):
                if line is None:
                    continue

                line = line.strip()
                if not line:
                    continue

                # 智谱API SSE格式: data: {...}
                if line.startswith('data: '):
                    data_str = line[6:]  # 去掉 "data: " 前缀

                    # 检查是否是结束标记
                    if data_str == '[DONE]':
                        if detailed_logs_enabled():
                            log_info('%s', "   ✅ 流式输出完成\n")
                        return

                    try:
                        data = json.loads(data_str)
                        if 'choices' in data and len(data['choices']) > 0:
                            delta = data['choices'][0].get('delta', {})
                            content = delta.get('content', '')
                            if content:
                                yield content
                    except json.JSONDecodeError:
                        continue

            # 如果正常结束(没有收到[DONE]标记)
            return

        except requests.exceptions.Timeout:
            last_error = f"{model_name} 请求超时"
            if detailed_logs_enabled():
                log_warn('%s', f"      ❌ 超时: {model_name}")
            continue

        except requests.exceptions.ConnectionError as e:
            last_error = get_user_facing_ai_error(e)
            if detailed_logs_enabled():
                log_warn('%s', f"      ❌ 网络连接失败: {e!r}")
            break

        except requests.exceptions.HTTPError as e:
            status_code = e.response.status_code if hasattr(e, 'response') else 'Unknown'
            if status_code in (401, 403):
                last_error = "AI API Key 无效或权限不足，请检查 rt('ZHIPU_API_KEY', ZHIPU_API_KEY)_TEXT"
            elif status_code == 429:
                last_error = "AI 调用额度不足或请求过于频繁，请稍后再试"
            else:
                last_error = f"AI 服务返回 HTTP {status_code}"
            if detailed_logs_enabled():
                log_warn('%s', f"      ❌ HTTP错误: {status_code} ({last_error})")
            continue

        except Exception as e:
            last_error = get_user_facing_ai_error(e)
            if detailed_logs_enabled():
                log_warn('%s', f"      ❌ 异常: {e!r}")
            continue

    # 所有模型都失败
    if detailed_logs_enabled():
        log_warn('%s', f"   ❌ 所有模型流式调用失败: {last_error}\n")
    yield f"\n[错误: {last_error or 'AI 服务暂时不可用，请稍后重试'}]"


def call_ai_api_stream(prompt):
    """智能 AI API 流式调用 - 返回SSE生成器"""
    if rt('TEXT_GENERATION_API_KEY', TEXT_GENERATION_API_KEY):
        return _call_zhipu_api_stream(ZHIPU_API_URL, rt('TEXT_GENERATION_API_KEY', TEXT_GENERATION_API_KEY), prompt)
    else:
        # 返回一个单次生成器
        def error_gen():
            yield "\n[错误: 未配置 rt('ZHIPU_API_KEY', ZHIPU_API_KEY)_TEXT]"
        return error_gen()


def extract_ai_stream_error(chunk):
    """识别 AI 流式生成器返回的错误标记，避免把错误文本当成正文展示。"""
    if not isinstance(chunk, str):
        return None
    text = chunk.strip()
    if text.startswith('[错误:') and text.endswith(']'):
        return text[len('[错误:'):-1].strip()
    return None


def call_ai_api(prompt, api_type="auto"):
    """智能 AI API 调用函数"""
    max_retries = API_MAX_RETRIES
    api_list = []

    if api_type == "auto" and rt('TEXT_GENERATION_API_KEY', TEXT_GENERATION_API_KEY):
        api_list.append({"type": "zhipu", "url": ZHIPU_API_URL, "key": rt('TEXT_GENERATION_API_KEY', TEXT_GENERATION_API_KEY)})

    if not api_list:
        return {
            'success': False,
            'content': None,
            'error': '未配置 API Key',
            'api_used': 'none'
        }

    for api_info in api_list:
        api_name = api_info["type"]
        current_url = api_info["url"]
        current_key = api_info["key"]

        try:
            if api_name == "zhipu":
                result = _call_zhipu_api(current_url, current_key, prompt, max_retries)

            if result['success']:
                result['api_used'] = api_name
                return result

        except Exception:
            continue

    return {
        'success': False,
        'content': None,
        'error': '所有 API 调用失败',
        'api_used': 'none'
    }



def _sse_response(generator, done_data=None):
    """将生成器包装为 SSE Response"""
    def sse_generator():
        for chunk in generator:
            yield f"data: {json.dumps({'content': chunk}, ensure_ascii=False)}\n\n"
        if done_data:
            yield f"data: {json.dumps(done_data, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"

    return Response(
        stream_with_context(sse_generator()),
        mimetype='text/event-stream',
        headers={
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
            'Connection': 'keep-alive'
        }
    )




__all__ = [
    '_call_zhipu_api',
    '_call_zhipu_api_stream',
    '_sse_response',
    'call_ai_api',
    'call_ai_api_stream',
    'extract_ai_stream_error',
    'get_user_facing_ai_error',
]
