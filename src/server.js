'use strict';
// HTTP server with no external dependencies: a small JSON API, static files and
// Server-Sent Events so every screen (kiosk, staff, admin) updates live.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Engine, ProcessError } = require('./engine');
const dmn = require('./dmn');

const PUBLIC = path.join(__dirname, '..', 'public');
const PROCESS = path.join(__dirname, '..', 'process');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.bpmn': 'application/xml', '.dmn': 'application/xml', '.svg': 'image/svg+xml' };

function createApp(engine = new Engine()) {
  const clients = new Set();
  engine.on('change', (evt) => {
    const data = `data: ${JSON.stringify(evt)}\n\n`;
    for (const res of clients) res.write(data);
  });

  const routes = [
    ['GET', /^\/api\/state$/, () => engine.snapshot()],
    ['GET', /^\/api\/dmn$/, () => dmn.loadTable()],
    ['POST', /^\/api\/dmn\/evaluate$/, (_, b) => dmn.evaluate(b)],
    ['POST', /^\/api\/carts$/, (_, b) => engine.checkout(b.items, b.channel)],
    ['GET', /^\/api\/carts\/(\d+)$/, ([id]) => engine.cartView(engine.cart(id))],
    ['PUT', /^\/api\/carts\/(\d+)$/, ([id], b) => engine.modifyCart(id, b.items)],
    ['POST', /^\/api\/carts\/(\d+)\/pay$/, ([id]) => engine.pay(id)],
    ['POST', /^\/api\/carts\/(\d+)\/cancel$/, ([id]) => engine.cancelCart(id)],
    ['GET', /^\/api\/orders\/(\d+)$/, ([id]) => engine.orderView(engine.order(id))],
    ['POST', /^\/api\/orders\/(\d+)\/kitchen-check$/, ([id], b) => engine.kitchenCheck(id, b.ok === true, b.note)],
    ['POST', /^\/api\/orders\/(\d+)\/scan$/, ([id], b) => engine.scan(id, b.result || 'ok')],
    ['POST', /^\/api\/orders\/(\d+)\/hand-over$/, ([id]) => engine.handOver(id)],
    ['POST', /^\/api\/orders\/(\d+)\/accept$/, ([id]) => engine.customerAccepts(id)],
    ['POST', /^\/api\/orders\/(\d+)\/complaints$/, ([id], b) => engine.submitComplaint(id, b)],
    ['GET', /^\/api\/complaints\/(\d+)$/, ([id]) => engine.complaintView(engine.complaint(id))],
    ['POST', /^\/api\/complaints\/(\d+)\/employee$/, ([id], b) => engine.employeeResolve(id, b.wholeOrder === true)],
    ['POST', /^\/api\/complaints\/(\d+)\/manager$/, ([id], b) => engine.managerResolve(id, b.decision, b.note)],
    ['PUT', /^\/api\/products\/([\w-]+)\/price$/, ([id], b) => engine.setPrice(id, b.price)],
    ['PUT', /^\/api\/inventory\/([\w-]+)$/, ([id], b) => engine.setStock(id, b.stock)],
    ['POST', /^\/api\/reset$/, () => { engine.reset(); return { ok: true }; }],
  ];

  function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', (c) => {
        raw += c;
        if (raw.length > 1e5) reject(new ProcessError('Request too large', 413));
      });
      req.on('end', () => {
        if (!raw) return resolve({});
        try { resolve(JSON.parse(raw)); } catch { reject(new ProcessError('Invalid JSON')); }
      });
      req.on('error', reject);
    });
  }

  function serveFile(res, base, rel) {
    const file = path.normalize(path.join(base, rel));
    if (!file.startsWith(base)) return send(res, 404, { error: 'Not found' });
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
      if (p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write('retry: 2000\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (p.startsWith('/api/')) {
        for (const [method, re, handler] of routes) {
          const m = p.match(re);
          if (m && req.method === method) {
            const body = method === 'GET' ? {} : await readBody(req);
            return send(res, 200, handler(m.slice(1), body || {}));
          }
        }
        return send(res, 404, { error: 'Unknown API route' });
      }
      if (p.startsWith('/process/')) return serveFile(res, PROCESS, p.slice('/process/'.length));
      const page = { '/': 'index.html', '/kiosk': 'kiosk.html', '/remote': 'kiosk.html', '/staff': 'staff.html', '/admin': 'admin.html', '/diagram': 'diagram.html' }[p];
      return serveFile(res, PUBLIC, page || p.slice(1));
    } catch (err) {
      const status = err instanceof ProcessError ? err.status : 500;
      if (status === 500) console.error(err);
      return send(res, status, { error: err.message, details: err.details });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => {
    console.log(`TO-BE process prototype running on http://localhost:${port}`);
    console.log(`  Kiosk (9:16):   http://localhost:${port}/kiosk`);
    console.log(`  Remote order:   http://localhost:${port}/remote`);
    console.log(`  Staff screens:  http://localhost:${port}/staff`);
    console.log(`  Prices & stock: http://localhost:${port}/admin`);
    console.log(`  BPMN diagram:   http://localhost:${port}/diagram`);
  });
}

module.exports = { createApp };
