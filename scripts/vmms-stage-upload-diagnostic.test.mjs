import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyUploadFailure} from './vmms-stage-upload-diagnostic.mjs';
test('allowlisted error categories contain no raw secret or error message',()=>{
 for(const [raw,category] of [
 ['Worker last updated via the script API. Aborting the upload operation because of conflicts','EXPECTED_API_SOURCE_STRICT_CONFLICT'],
 ['Authentication error [code: 10000] HTTP 403','PERMISSION_DENIED'],
 ['Unable to resolve inherit binding [code: 10057]','BINDING_INHERITANCE'],
 ['Missing required secret','REQUIRED_SECRET_MISSING'],
 ['Unexpected conflict with remote variable','UNEXPECTED_CONFLICT'],
 ['unrecognized text','UNKNOWN']]){
  const result=classifyUploadFailure(raw+' private-value-NEVER-PRINT');assert.equal(result.category,category);assert.ok(!JSON.stringify(result).includes('private-value'));assert.deepEqual(Object.keys(result).sort(),['category','httpStatus','providerCode']);
 }
});
