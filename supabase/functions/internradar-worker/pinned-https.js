import {Buffer} from 'node:buffer';
import {HTTPParser} from 'http-parser-js';

// The edge HTTP client cannot override DNS. Connect to the validated IP first,
// then use the employer hostname for TLS verification and the HTTP Host header.
export async function pinnedHttps(url, pin, {signal, maxBytes, headers}) {
  signal.throwIfAborted();
  let socket = await Deno.connect({hostname:pin.address, port:443});
  function close() {
    try { socket.close(); } catch { /* The peer or timeout already closed it. */ }
  }
  signal.addEventListener('abort', close, {once:true});
  try {
    signal.throwIfAborted();
    socket = await Deno.startTls(socket, {hostname:url.hostname});
    signal.throwIfAborted();
    const accept = new Headers(headers).get('accept') || 'text/html';
    let bytes = new TextEncoder().encode([
      `GET ${url.pathname}${url.search} HTTP/1.1`, `Host: ${url.hostname}`,
      'User-Agent: InternRadarBot/1.0', `Accept: ${accept}`, 'Accept-Encoding: identity',
      'Connection: close', '', ''
    ].join('\r\n'));
    while (bytes.length) bytes = bytes.subarray(await socket.write(bytes));

    const parser = new HTTPParser(HTTPParser.RESPONSE);
    const responseHeaders = new Headers();
    const chunks = [];
    let status, complete = false, skipBody = false, wireBytes = 0;
    parser[HTTPParser.kOnHeadersComplete] = (info) => {
      status = info.statusCode;
      if (status < 200) throw new Error('Unsupported informational response.');
      for (let i = 0; i < info.headers.length; i += 2) {
        responseHeaders.append(info.headers[i], info.headers[i+1]);
      }
      skipBody = status >= 300 || status === 204 || status === 205;
      if (!skipBody && !['identity',null].includes(responseHeaders.get('content-encoding'))) {
        throw new Error('Compressed career page cannot be read within the byte limit.');
      }
      return skipBody;
    };
    parser[HTTPParser.kOnBody] = (chunk) => { if (!skipBody) chunks.push(Buffer.from(chunk)); };
    parser[HTTPParser.kOnMessageComplete] = () => { complete = true; };
    const buffer = Buffer.alloc(16 * 1024);
    while (!complete && !skipBody) {
      const count = await socket.read(buffer);
      if (count === null) {
        const error = parser.finish();
        if (error || !complete) throw error || new Error('Incomplete career page response.');
        break;
      }
      wireBytes += count;
      if (wireBytes > maxBytes) throw new Error('Career page exceeds the permitted size.');
      const result = parser.execute(buffer.subarray(0,count));
      if (result instanceof Error) throw result;
    }
    const response = new Response(skipBody ? null : Buffer.concat(chunks), {status,headers:responseHeaders});
    Object.defineProperty(response, 'url', {value:url.href});
    return response;
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}
