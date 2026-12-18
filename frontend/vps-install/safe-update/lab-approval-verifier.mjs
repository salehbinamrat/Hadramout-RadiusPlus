// Installed ONLY in the disposable VM instead of the network release verifier.
// Exercise the production manifest parser and asset digest check against root-owned
// synthetic approval. No production code or published release accepts this fixture.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {verifyApprovalAsset,matchesApproval,SERVER_REPOSITORY} from './server-update-policy.ts';
if(process.getuid?.()!==0 || !readFileSync('/etc/hostname','utf8').trim().startsWith('hadramout-reboot-lab'))process.exit(1);
const bytes=readFileSync('/var/lib/hadramout-update/private/lab-approval.json');
const metadata={name:'hadramout-server-update.json',browser_download_url:'https://github.com/'+SERVER_REPOSITORY+'/releases/download/server-approved/hadramout-server-update.json',size:bytes.length,digest:'sha256:'+createHash('sha256').update(bytes).digest('hex')};
const approval=verifyApprovalAsset(metadata,bytes);
if(!matchesApproval(approval,process.argv[2],process.argv[3]))process.exit(1);
process.stdout.write(approval.tree+'\n');
