import http from 'node:http';import {readFile} from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {handleAction} from './lib/engine.js';
const root=fileURLToPath(new URL('./public/',import.meta.url));const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'};
export const server=http.createServer(async(req,res)=>{
  try {const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/api/simulate'){
    if(req.method!=='POST'){res.writeHead(405,{'Allow':'POST'});return res.end();}
    const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>512000){res.writeHead(413);return res.end();}chunks.push(chunk);}
    try{const output=handleAction(JSON.parse(Buffer.concat(chunks).toString()));res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(output));}catch(e){res.writeHead(400,{'Content-Type':'application/json'});return res.end(JSON.stringify({error:e.message}));}
  }
  const f=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));const relative=path.relative(root,f);if(relative.startsWith('..')||path.isAbsolute(relative)){res.writeHead(403);return res.end();}
  try{const data=await readFile(f);res.writeHead(200,{'Content-Type':types[path.extname(f)]||'application/octet-stream'});res.end(data);}catch{res.writeHead(404);res.end('Not found');}
  }catch{res.writeHead(500);res.end('Server error');}
});
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const port=Number(process.env.PORT)||3000;server.listen(port,'0.0.0.0',()=>console.log(`PayFlow Lab: http://localhost:${port}`));}
