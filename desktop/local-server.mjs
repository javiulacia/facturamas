import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

export function createLocalServer(directory, frontendOrigin, apiOrigin) {
  const host = new URL(frontendOrigin).host
  // Never resolve a URL against the filesystem. Only regular files shipped in
  // the application can be served, even during development outside the ASAR.
  const assets = new Map()
  function collect(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      const key = prefix + '/' + entry.name
      if (entry.isDirectory()) collect(file, key)
      else if (entry.isFile()) assets.set(key, file)
    }
  }
  collect(directory, '')
  const policy = [
    "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:", "img-src 'self' data: blob: https: " + apiOrigin,
    "connect-src 'self' blob: https://facturamas.es " + apiOrigin,
    'frame-src ' + apiOrigin, "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
  ].join('; ')

  return http.createServer({ headersTimeout: 5000, requestTimeout: 10000 }, (req, res) => {
    const fail = code => { res.writeHead(code); res.end() }
    if (req.headers.host !== host) return fail(403)
    if (!['GET', 'HEAD'].includes(req.method)) return fail(405)
    let route
    try { route = decodeURIComponent(req.url.split('?')[0]) } catch { return fail(400) }
    if (!route.startsWith('/') || /[\\:\0]/.test(route) || route.split('/').includes('..')) return fail(403)
    const filename = assets.get(route) ?? (!path.extname(route) && assets.get('/index.html'))
    if (!filename) return fail(404)
    fs.readFile(filename, (error, data) => {
      if (error) return fail(500)
      res.writeHead(200, {
        'Content-Type': types[path.extname(filename)] || 'application/octet-stream',
        'Content-Security-Policy': policy,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
      })
      res.end(req.method === 'HEAD' ? undefined : data)
    })
  })
}
