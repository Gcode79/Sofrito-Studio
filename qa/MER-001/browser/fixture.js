import worker from './src/worker.js';
globalThis.fetch=async (url,opts)=>{
 if(url==='https://challenges.cloudflare.com/turnstile/v0/siteverify' && opts.body.get('response')==='fixture')return Response.json({success:true,hostname:'127.0.0.1'});
 throw Error('outbound disabled');
};
export default worker;
