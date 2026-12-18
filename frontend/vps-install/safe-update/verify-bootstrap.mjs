import {fetchServerApproval,matchesApproval} from '../../../backend/src/server/server-update-policy.ts';
const [commit,digest]=process.argv.slice(2);
const approval=await fetchServerApproval();
if(!matchesApproval(approval,commit,digest))process.exit(1);
process.stdout.write(approval.tree+'\n');
