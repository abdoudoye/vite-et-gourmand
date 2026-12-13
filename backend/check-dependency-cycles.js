const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const graph = new Map();
function visit(file) {
  file = require.resolve(file);
  if (graph.has(file) || !file.startsWith(root) || file.includes('node_modules')) return;
  const source = fs.readFileSync(file, 'utf8');
  const dependencies = [...source.matchAll(/require\s*\(\s*["'](\.[^"']+)["']\s*\)/g)].map(m => require.resolve(path.resolve(path.dirname(file), m[1]))).filter(f => f.startsWith(root) && !f.includes('node_modules'));
  graph.set(file, dependencies);
  dependencies.forEach(visit);
}
function scan(dir) { for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {if(entry.name==='node_modules')continue;const file=path.join(dir,entry.name);if(entry.isDirectory())scan(file);else if(file.endsWith('.js'))visit(file);} }
scan(root);
const active=new Set(),done=new Set(),cycles=[];
function dfs(file, stack=[]) {if(active.has(file)){cycles.push([...stack,file].map(f=>path.relative(root,f)));return;}if(done.has(file))return;active.add(file);for(const dep of graph.get(file)||[])dfs(dep,[...stack,file]);active.delete(file);done.add(file);}
for(const file of graph.keys())dfs(file);
console.log(JSON.stringify({files:graph.size,cycles},null,2));
if(cycles.length)process.exitCode=1;
