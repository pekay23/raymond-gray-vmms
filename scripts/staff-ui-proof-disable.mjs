import {writeFile} from 'node:fs/promises';
import {approved,getHyperdrive,config} from './staff-ui-proof-common.mjs';
try{
 approved();
 const hd=await getHyperdrive();
 await writeFile(process.env.VMMS_UI_PROOF_CONFIG_FILE,JSON.stringify(config(hd)),{mode:0o600});
 console.log('Disabled staging configuration prepared.');
}catch{console.error('Could not prepare disabled staging configuration.');process.exitCode=1;}
