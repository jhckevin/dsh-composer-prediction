import {modern,prepareReference} from './setup.mjs';
import {spawnSync} from 'node:child_process';
const old=await prepareReference('9c2670d3bce5275e0d1610272958121af87787bb','7f4dea3e905e35473bb0fee6849e6b92a054c375282942666d777f5f4410f987');
const rc4=await prepareReference('a27af8b2726eccfcbdbffc1c79b5100248bb81bc','6966de8a560b4a34299a17d376fac512cef53f447d32e77ab3465ef38b045cab');
const earliest=await prepareReference('66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db','0c57d6c420a5f31a8fda7adffde9c146ef229b0afa749698ba193adf6a42be5a');
for(const dir of [earliest,old,modern,rc4]){
 console.log('Host integration:',dir);
 const test=spawnSync(process.execPath,['--test','plugin/tests/*.test.*'],{stdio:'inherit',env:{...process.env,DSH_REFERENCE_SOURCE:dir}});
 if(test.status!==0)process.exit(test.status??1);
}
