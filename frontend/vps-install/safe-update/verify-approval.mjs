import {fetchServerApproval,matchesApproval,safeReleaseTree,antennaExpansion,restoreSource} from './server-update-policy.ts';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const [commit,digest]=process.argv.slice(2);
if(commit==='--tree') {
 if(!safeReleaseTree(readFileSync(0,'utf8')))process.exit(1);
} else if(commit==='--transition'){
 // Invoked as the app user, never execute a Git command in an app-owned tree as root.
 const [, , ,base,target,mode,source]=process.argv;
 const git=args=>execFileSync('git',['--no-replace-objects','-c','core.hooksPath=/dev/null',...args],{encoding:'utf8',stdio:'pipe',timeout:15000});
 if(mode==='airmax-24-to-25'&&source==='-'&&antennaExpansion(git,base,target))process.exit(0);
 if(mode==='unchanged'&&/^[a-f0-9]{40}$/.test(source)&&
    restoreSource(git,base,{commit:target,schemaPolicy:mode,notes:'RESTORE-CODE '+source+'\nverified'})===source)process.exit(0);
 process.exit(1);
} else {
 const a=await fetchServerApproval();
 if(!a||!matchesApproval(a,commit,digest))process.exit(1);
 const source=a.notes.startsWith('RESTORE-CODE ')?/^RESTORE-CODE ([0-9a-f]{40})\n\S/.exec(a.notes)?.[1]:'-';
 if(!source)process.exit(1);
 process.stdout.write([a.tree,a.archiveSize,a.fromVersion,a.version,a.schemaPolicy,source].join(' ')+'\n');
}
