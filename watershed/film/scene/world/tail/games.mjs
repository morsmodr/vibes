import {mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const [dir,k]=process.argv.slice(2),root=resolve(dir);
const load=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const plan=load('plan'),run=load('run'),folder=join(root,k,'games');
const baseline={version:'basin-brief/1',recipe:plan.before[k]},cfg=run.configs[k];
const {groups}=load(k+'/summary');
const dev=[...new Set([groups.known[0],groups.candidate[0],groups.random[0]])];
mkdirSync(folder,{recursive:true});
for(const seed of dev)for(const [variant,name] of [['a','control'],['b','winner']])
 copyFileSync(join(root,k,seed+'-'+variant+'.f32'),join(folder,seed+'-'+name+'.f32'));
writeFileSync(join(folder,'selection.json'),JSON.stringify({dev,hold:[],baseline,version:cfg.version,final:{recipe:cfg.recipe}},null,2));
execFileSync(process.execPath,['--no-warnings','--experimental-strip-types',fileURLToPath(new URL('../../basin/solver.mjs',import.meta.url)),folder,'--resume'],{stdio:'inherit'});
