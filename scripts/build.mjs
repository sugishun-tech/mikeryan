import fs from 'node:fs';
import path from 'node:path';
import {root,siteFiles} from './site.mjs';

const files=siteFiles();
const dist=path.join(root,'dist');
fs.rmSync(dist,{recursive:true,force:true});
for (const name of files) {
  const target=path.join(dist,name);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  if(name==='CHANGELOG.md'){
    // Historical reports, including raw logs, are source-only. Keep the exact
    // source references in the distribution without linking to missing files.
    const log=fs.readFileSync(path.join(root,name),'utf8');
    fs.writeFileSync(target,log.replace(/\[([^\]]+)\]\((docs\/history\/[^)]+)\)/g,'$1 (source archive, `$2`)'));
  }else fs.copyFileSync(path.join(root,name),target);
}
console.log(`Static site created in dist/ (${files.size} files). No npm install or bundler required.`);
