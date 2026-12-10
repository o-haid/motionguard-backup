import http from 'node:http';
import { internalHeaders, serviceUrl } from './service.js';

export function proxyApi(service, namespace, requireAccount) {
  return [requireAccount, (req,res) => {
    const headers = {
      ...internalHeaders(), 'X-MG-User': req.doctor.id, 'X-MG-Role': req.doctor.role,
    };
    for (const name of ['content-type','content-length','range']) if (req.headers[name]) headers[name] = req.headers[name];
    // Express supplies the path relative to this mount. Only route segments are forwarded.
    const [suffix, query] = req.url.split(/\?(.*)/s, 2);
    if (!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(suffix)) {
      return res.status(400).json({message:'Некоректна адреса запиту.'});
    }
    const target = new URL(serviceUrl(service));
    target.pathname = namespace + suffix.split('/').map(encodeURIComponent).join('/');
    target.search = new URLSearchParams(query).toString();
    const outgoing = http.request(target, {
      method:req.method, headers, timeout:180000,
    }, upstream => {
      for (const key of ['content-type','content-length','content-range','accept-ranges','content-disposition']) {
        if (upstream.headers[key]) res.set(key, upstream.headers[key]);
      }
      res.status(upstream.statusCode);
      upstream.on('error', () => res.destroy());
      upstream.pipe(res);
    });
    outgoing.on('timeout', () => outgoing.destroy());
    outgoing.on('error', () => {
      if (!res.headersSent) res.status(502).json({message:'Сервіс тимчасово недоступний.'});
      else res.destroy();
    });
    res.on('close', () => { if (!res.writableEnded) outgoing.destroy(); });
    req.pipe(outgoing);
  }];
}

export function proxyCameraSocket(server) {
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/camera-socket') return socket.destroy();
    const headers = {...internalHeaders()};
    for (const key of ['upgrade','connection','sec-websocket-key','sec-websocket-version','sec-websocket-protocol']) {
      if (req.headers[key]) headers[key]=req.headers[key];
    }
    const upstream = http.request(new URL(serviceUrl('cameras')), {
      path:url.pathname+url.search,headers,timeout:10000,
    });
    upstream.on('upgrade', (res, remote, buffer) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(res.headers).map(([k,v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
      if (head.length) remote.write(head);
      if (buffer.length) socket.write(buffer);
      remote.on('error', () => socket.destroy());
      socket.on('error', () => remote.destroy());
      remote.on('close', () => socket.destroy());
      socket.on('close', () => remote.destroy());
      remote.pipe(socket).pipe(remote);
    });
    upstream.on('response', res => {
      res.resume();
      socket.end(`HTTP/1.1 ${res.statusCode} ${http.STATUS_CODES[res.statusCode]}\r\nConnection: close\r\n\r\n`);
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => socket.destroy());
    upstream.end();
  });
}
