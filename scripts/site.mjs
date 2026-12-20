import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {VERSION} from '../js/core/config.js';

export const root = fileURLToPath(new URL('../',import.meta.url));
const read = name => fs.readFileSync(path.join(root,name),'utf8');

// Follow the actual static module graph. A stray file in an application or
// documentation directory must not silently become part of the public build.
export function siteFiles() {
  const version = JSON.parse(read('package.json')).version;
  if (!/^\d+\.\d+\.\d+$/.test(version) || VERSION !== version)
    throw Error('Package version differs from runtime version');
  const files = new Set([
    'index.html','.nojekyll','default.json','CHANGELOG.md','LICENSE','THIRD_PARTY_NOTICES.md',
    'docs/index.html','docs/README.md','docs/ARCHITECTURE.md','docs/SECURITY.md','docs/MIGRATION.md',
    'docs/TRAFFIC.md','docs/TESTING.md','docs/TEST_RESULTS.md','docs/RELEASE.md'
  ]);
  function add(source,ref) {
    const name = path.posix.join(path.posix.dirname(source),ref.split('?')[0]);
    if (!/^(js\/.+\.js|assets\/.+\.(css|svg)|docs\/style\.css)$/.test(name) ||
        !ref.endsWith('?v='+version) || ref.indexOf('?')!==ref.lastIndexOf('?'))
      throw Error(`Unexpected or unversioned dependency in ${source}: ${ref}`);
    files.add(name);
  }
  for (const name of files) {
    const local = path.resolve(root,name);
    if (!fs.statSync(local).isFile() || fs.realpathSync(local)!==local) throw Error('Expected a regular site file: '+name);
    if (name.endsWith('.html')) {
      for (const match of read(name).matchAll(/(?:src|href)="([^"]+\.(?:js|css|svg)(?:[?#][^"]*)?)"/g))
        add(name,match[1]);
    } else if (name.endsWith('.js')) {
      const text = read(name);
      for (const match of text.matchAll(/(?:\bfrom\s+|\bimport\s*(?:\(\s*)?|new URL\(\s*)['"]([^'"]+\.(?:js|svg))(\?[^'"]*)?['"]/g))
        add(name,match[1]+(match[2]??''));
      if (name==='js/network/client.js' && !text.includes("name: 'mikeryan-"+version+"'"))
        throw Error('SharedWorker name differs from runtime version');
    }
  }
  if (!files.has('js/network/shared-worker.js') || !files.has('js/app.js')) throw Error('Missing app or worker entry point');
  return files;
}
