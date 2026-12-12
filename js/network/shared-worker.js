import { Storage } from '../core/storage.js?v=1.3.11';
import { RelayPool } from './pool.js?v=1.3.11';
const storage = new Storage();
const pool = new RelayPool(storage);
const allowed = new Set(['query', 'preconnect', 'publish', 'stats', 'authInfo', 'authenticate']);
self.onconnect = event => {
  const port = event.ports[0];
  port.onmessage = async ({ data }) => {
    const { id, method, payload } = data ?? {};
    if (method === 'hello') { port.postMessage({ id, result: { ready: true } }); return; }
    if (!allowed.has(method)) return;
    try { port.postMessage({ id, result: await pool[method](payload) }); }
    catch (e) { try { port.postMessage({ id, error: e.message }); } catch {} }
  };
  port.start();
};
