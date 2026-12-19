import {createServer} from 'node:http';
import {realpath,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {dirname,extname,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.sql':'text/plain; charset=utf-8','.wasm':'application/wasm','.woff2':'font/woff2','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.json':'application/json','.pdf':'application/pdf'};
export async function serveTraining(root=resolve(here,'dist'),port=4173){
 const dir=await realpath(root);
 const server=createServer(async (req,res)=>{
  try{
   if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405,{'Allow':'GET, HEAD'}).end();return;}
   const name=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
   const nameOnly=name==='/'?'/index.html':name;
   const candidate=resolve(dir,'.'+nameOnly);
   if(!candidate.startsWith(dir+sep)){res.writeHead(404).end();return;}
   const file=await realpath(candidate);
   if(!file.startsWith(dir+sep)){res.writeHead(404).end();return;}
   const info=await stat(file);
   if(!info.isFile()){res.writeHead(404).end();return;}
   res.writeHead(200,{'Content-Type':types[extname(file)]??'application/octet-stream',
    'Content-Length':info.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   if(req.method==='HEAD'){res.end();return;}
   createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  }catch{res.writeHead(404).end();}
 });
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
 return {server,url:'http://127.0.0.1:'+server.address().port+'/'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const port=Number(process.argv[2]??4173);
 if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid port');
 const {url}=await serveTraining(resolve(here,'dist'),port);
 console.log('Open in your browser: '+url+'   (training data only, Ctrl+C exits)');
}
