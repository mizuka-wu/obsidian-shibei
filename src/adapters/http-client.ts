// adapters/http-client —— 网络请求与流式解析（规范 §2.2）。
// 规范 §2.3 允许 requestUrl 或标准 fetch。这里选标准 fetch：requestUrl 公开参数无 AbortSignal，
// 无法满足 §3.3"取消必须传到最底层"（A8）。代价：个别不支持 CORS 的服务商会被浏览器层拦截，
// 记入已知风险，将来可加 requestUrl 非流式兜底（走变更流程）。
export interface HttpRequestSpec {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
}

export interface HttpStreamResult {
  status: number;
  /** 非流式/错误时的完整响应体 */
  bodyText: string;
}

/**
 * 发起请求；每个流式分片解码后回调 onText（SSE 行切分由调用方 provider 做）。
 * signal 中止时 reader 立即 cancel，fetch 请求真正中断（A8）。
 */
export async function httpStream(
  spec: HttpRequestSpec,
  onText: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<HttpStreamResult> {
  const res = await window.fetch(spec.url, {
    method: spec.method,
    headers: spec.headers,
    body: spec.body,
    signal,
  });
  if (!res.body || res.status >= 400) {
    const bodyText = await res.text();
    return { status: res.status, bodyText };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const tail: string[] = [];
  for (;;) {
    const { done, value } = await reader.read(); // signal abort 时 read 抛 AbortError
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    tail.push(chunk);
    onText(chunk);
  }
  tail.push(decoder.decode()); // flush
  return { status: res.status, bodyText: tail.join('') };
}

/** 非流式一次性请求（listModels 等） */
export async function httpOnce(spec: HttpRequestSpec, signal?: AbortSignal): Promise<HttpStreamResult> {
  const res = await window.fetch(spec.url, {
    method: spec.method,
    headers: spec.headers,
    body: spec.body,
    signal,
  });
  return { status: res.status, bodyText: await res.text() };
}
