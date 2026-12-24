import {modern,prepareReference} from './setup.mjs';
import {spawnSync} from 'node:child_process';
const old=await prepareReference('9c2670d3bce5275e0d1610272958121af87787bb','7f4dea3e905e35473bb0fee6849e6b92a054c375282942666d777f5f4410f987');
for(const dir of [old,modern]){
 const test=spawnSync(process.execPath,['--test','plugin/tests/*.test.*'],{stdio:'inherit',env:{...process.env,DSH_REFERENCE_SOURCE:dir}});
 if(test.status!==0)process.exit(test.status??1);
}
