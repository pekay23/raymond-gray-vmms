// Only fixed categories and numeric provider codes; never print raw CLI logs.
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
export function classifyUploadFailure(raw){
 const code=(raw.match(/\[code:\s*(\d{3,6})\]/i)||[])[1]??null;
 const status=(raw.match(/\bHTTP\s+(4\d\d|5\d\d)\b/i)||[])[1]??null;
 let category='UNKNOWN';
 if(/last updated via the script API/i.test(raw)&&/Aborting the upload operation because of conflicts/i.test(raw))category='EXPECTED_API_SOURCE_STRICT_CONFLICT';
 else if(/Authentication error|permission denied|not authorized|forbidden/i.test(raw)||status==='401'||status==='403')category='PERMISSION_DENIED';
 else if(code==='10057'||/inherit binding|binding inheritance/i.test(raw))category='BINDING_INHERITANCE';
 else if(/required secret.*missing|missing required secret|secrets are missing/i.test(raw))category='REQUIRED_SECRET_MISSING';
 else if(/conflict|override remote|would you like to continue/i.test(raw))category='UNEXPECTED_CONFLICT';
 return {category,providerCode:code?Number(code):null,httpStatus:status?Number(status):null};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{console.log(JSON.stringify(classifyUploadFailure(await readFile(process.argv[2],'utf8'))));}catch{console.log(JSON.stringify({category:'UNKNOWN',providerCode:null,httpStatus:null}));}
}
