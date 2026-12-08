// Loopback-only static image cache for the Android emulator demo. This never
// fetches remote URLs and is not part of the production API.
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const cache = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'visible-demo', 'images')
createServer((request, response) => {
  const name = request.url?.slice(1) || ''
  if (request.method !== 'GET' || !/^[a-f0-9]{64}\.(jpg|png)$/.test(name)) {
    response.writeHead(404).end()
    return
  }
  const file = createReadStream(join(cache, name))
  file.on('error', () => { if (!response.headersSent) response.writeHead(404).end(); else response.destroy() })
  file.on('open', () => { response.writeHead(200, { 'Content-Type': name.endsWith('.png') ? 'image/png' : 'image/jpeg', 'X-Content-Type-Options': 'nosniff' }); file.pipe(response) })
}).listen(4198, '127.0.0.1')