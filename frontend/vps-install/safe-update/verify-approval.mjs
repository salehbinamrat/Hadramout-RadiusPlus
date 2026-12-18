import {fetchServerApproval,matchesApproval,safeReleaseTree} from './server-update-policy.ts';
import {readFileSync} from 'node:fs';
const [commit,digest]=process.argv.slice(2);
if(commit==='--tree') {
 if(!safeReleaseTree(readFileSync(0,'utf8')))process.exit(1);
} else {
 const a=await fetchServerApproval();
 if(!a||!matchesApproval(a,commit,digest))process.exit(1);
 process.stdout.write([a.tree,a.archiveSize,a.fromVersion,a.version].join(' ')+'\n');
}
