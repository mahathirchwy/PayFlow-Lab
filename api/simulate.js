import {handleAction} from '../lib/engine.js';
export default function handler(req,res){
  if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Use POST'});}
  try {const body=typeof req.body==='string'?JSON.parse(req.body):req.body;return res.status(200).json(handleAction(body));}
  catch(e){return res.status(400).json({error:e.message});}
}
