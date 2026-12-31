// Install a fresh session key only into the fixed, initially disabled staging Worker.
import {randomBytes} from 'node:crypto';
if(process.env.VMMS_UI_PROOF_APPROVED!=='isolated-synthetic-only'||
 process.env.VMMS_UI_PROOF_CONFIRM_SHA!==process.env.GITHUB_SHA)process.exit(1);
const account=process.env.CLOUDFLARE_ACCOUNT_ID,token=process.env.CLOUDFLARE_API_TOKEN;
if(!account||!token)process.exit(1);
try{
 const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/raymond-gray-vmms-ui-proof-stage/secrets',
  {method:'PUT',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
   body:JSON.stringify({name:'SESSION_SECRET',type:'secret_text',text:randomBytes(48).toString('base64url')})});
 if(!r.ok||(await r.json()).success!==true)throw Error();
 console.log('Synthetic staging session binding installed.');
}catch{console.error('Session binding installation failed.');process.exitCode=1;}
