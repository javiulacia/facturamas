import https from 'node:https'

export const sede = 'https://sede.agenciatributaria.gob.es/Sede/inicio.html'

// A fresh Node connection avoids Chromium's client-certificate selection,
// cookies, redirects and cached login pages. Never return response contents.
export function probeSede(signal, request = https.request, timeout = 10000) {
  return new Promise(resolve => {
    let timer, req, done = false
    const cancel = () => finish('cancelled')
    function finish(code) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      req?.destroy()
      resolve(code)
    }
    if (signal.aborted) return cancel()
    signal.addEventListener('abort', cancel, { once: true })
    timer = setTimeout(() => finish('timeout'), timeout)
    try {
      req = request(sede, { method: 'HEAD', agent: false, rejectUnauthorized: true, minVersion: 'TLSv1.2' }, response => {
        const status = response.statusCode
        if (!response.socket.authorized) finish('tls')
        else if (status >= 200 && status < 300) finish('reachable')
        else if (status >= 300 && status < 400) finish('redirect')
        else if (status === 401 || status === 403) finish('accessDenied')
        else finish('http')
        response.destroy()
      })
      req.on('error', error => {
        if (error.code === 'ETIMEDOUT') finish('timeout')
        else if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ISSUER/.test(error.code)) finish('tls')
        else finish('offline')
      })
      req.end()
    } catch { finish('offline') }
  })
}
