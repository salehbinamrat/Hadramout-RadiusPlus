import type { PrismaClient } from '@prisma/client';
export async function agentSessionPage(prisma:PrismaClient,agentId:string,page:number,limit:number) {
    return prisma.$queryRaw<Array<{
      radacctid:bigint;username:string;nasipaddress:string;nasportid:string|null;framedipaddress:string;
      callingstationid:string;calledstationid:string;acctsessionid:string;acctstarttime:Date|null;
      acctsessiontime:number|null;acctinputoctets:bigint|null;acctoutputoctets:bigint|null;
      expiresAt:Date|null;profileName:string;routerName:string;
    }>>`SELECT a.radacctid,a.username,a.nasipaddress,a.nasportid,a.framedipaddress,a.callingstationid,
        a.calledstationid,a.acctsessionid,a.acctstarttime,a.acctsessiontime,a.acctinputoctets,a.acctoutputoctets,
        v.expiresAt,p.name AS profileName,r.name AS routerName
      FROM radacct a
      JOIN hotspot_vouchers v ON v.code=a.username
      JOIN agents g ON g.id=v.agentId AND g.routerId=v.routerId AND g.isActive=1
      JOIN nas r ON r.id=v.routerId AND r.isActive=1 AND r.authMode='radius'
        AND (a.nasipaddress=r.nasname OR a.nasipaddress=r.ipAddress)
      JOIN hotspot_profiles p ON p.id=v.profileId
      WHERE v.agentId=${agentId} AND a.acctstoptime IS NULL
        AND a.acctsessionid NOT LIKE 'hs-sync-%' AND a.acctsessionid NOT LIKE 'mt-sync-%'
      ORDER BY a.acctstarttime DESC,a.radacctid DESC LIMIT ${limit+1} OFFSET ${(page-1)*limit}`;
}
