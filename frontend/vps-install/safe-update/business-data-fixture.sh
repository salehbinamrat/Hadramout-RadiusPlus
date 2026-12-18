#!/bin/bash
# CI-only representative business records, actual production schema.
# Never run on live data. Snapshot only fixture rows, not changing operational logs.
set -Eeuo pipefail
umask 077
[ "$(id -u)" = 0 ] && [ "$(hostname)" = hadramout-reboot-lab ] && [ -f /opt/hadramout-reboot-fixture/isolated-guest ] || exit 2
[ -f /etc/debian_version ] && [ "$(ps -p 1 -o comm=)" = systemd ] || exit 2
state=/var/lib/hadramout-update/private
db=hadramout_vm
sql(){ mariadb --no-defaults --protocol=socket -uroot --default-character-set=utf8mb4 --batch --skip-column-names "$db" "$@"; }
snapshot(){
  # Explicit business values and relationships, including credentials (synthetic);
  # only a hash is retained and printed, not row content. Volatile fields omitted.
  sql <<'SQL'
SELECT 'hotspotProfile',id,name,costPrice,sellingPrice,speed,validityUnit,validityValue,usageQuota,sharedUsers,isActive FROM hotspot_profiles WHERE id='ci_biz_hotspot';
SELECT 'voucher',id,code,password,profileId,routerId,agentId,status,voucherType,batchCode,expiresAt FROM hotspot_vouchers WHERE id IN ('ci_biz_sold','ci_biz_waiting') ORDER BY id;
SELECT 'nas',id,name,nasname,shortname,ipAddress,username,password,port,secret,authMode,isActive FROM nas WHERE id='ci_biz_router';
SELECT 'agent',id,name,phone,balance,minBalance,routerId,isActive FROM agents WHERE id='ci_biz_agent';
SELECT 'pppoeProfile',id,name,price,downloadSpeed,uploadSpeed,groupName,rateLimit,ipPoolName,isActive FROM pppoe_profiles WHERE id='ci_biz_ppp';
SELECT 'area',id,name,description,isActive FROM pppoe_areas WHERE id='ci_biz_area';
SELECT 'subscriber',id,username,password,name,phone,profileId,routerId,areaId,status,balance,subscriptionType,autoIsolationEnabled,autoRenewal,discount,installationPhotos FROM pppoe_users WHERE id='ci_biz_sub';
SELECT 'admin',id,username,password,name,role,isActive,area_id,collector_router_ids FROM admin_users WHERE id='ci_biz_admin';
SELECT 'permission',id,userId,permissionId FROM user_permissions WHERE id='ci_biz_grant';
SELECT 'invoice',id,invoiceNumber,userId,amount,status,dueDate,paidAt,notes FROM invoices WHERE id IN ('ci_biz_invoice_paid','ci_biz_invoice_due') ORDER BY id;
SELECT 'payment',id,invoiceId,amount,method,status,notes FROM payments WHERE id='ci_biz_payment';
SELECT 'category',id,name,type,description FROM transaction_categories WHERE id='ci_biz_category';
SELECT 'transaction',id,categoryId,type,amount,description,reference,pppoe_user_id FROM transactions WHERE id='ci_biz_transaction';
SELECT 'company',id,name,timezone,customerIdPrefix,bankAccounts,footerAdmin,gracePeriodDays,isolationEnabled,pppoeRenewalDaysBefore FROM companies WHERE id='ci_biz_company';
SELECT 'template',id,name,htmlTemplate,isDefault,isActive FROM voucher_templates WHERE id='ci_biz_template';
SELECT 'map',id,defaultLat,defaultLon,defaultZoom,mapTheme,followRoad FROM map_settings WHERE id='ci_biz_map';
SELECT 'accounting',acctuniqueid,username,nasipaddress,acctsessionid,acctsessiontime,acctinputoctets,acctoutputoctets,acctstoptime FROM radacct WHERE acctuniqueid='ci_biz_accounting';
SQL
}
fingerprint(){
  local snap
  snap=$(snapshot)
  # 19 records: one per each query, plus two vouchers and two invoices.
  [ "$(printf '%s\n' "$snap" | wc -l)" = 19 ] || { echo 'Business fixture rows missing' >&2;return 1; }
  printf '%s\n' "$snap" | sha256sum | cut -d' ' -f1
}
case "${1:-}" in
seed)
  [ ! -e "$state/business.sha256" ]
  [ "$(sql -e "SELECT COUNT(*) FROM hotspot_profiles WHERE id='ci_biz_hotspot'")" = 0 ]
  sql <<'SQL'
START TRANSACTION;
INSERT INTO nas (id,name,nasname,shortname,ipAddress,username,password,port,secret,authMode,isActive,updatedAt)
 VALUES ('ci_biz_router','CI Router','192.0.2.10','ci-biz','192.0.2.10','ci-router','fixture-only',8728,'fixture-radius','radius',0,NOW());
INSERT INTO agents (id,name,phone,balance,minBalance,routerId,isActive,updatedAt)
 VALUES ('ci_biz_agent','CI Agent','000000001',3456,100,'ci_biz_router',0,NOW());
INSERT INTO hotspot_profiles (id,name,costPrice,sellingPrice,speed,validityUnit,validityValue,usageQuota,sharedUsers,isActive,updatedAt)
 VALUES ('ci_biz_hotspot','CI 5GB',200,450,'5M/2M','DAYS',30,5368709120,2,1,NOW());
INSERT INTO hotspot_vouchers (id,code,password,profileId,routerId,agentId,status,voucherType,batchCode,expiresAt,updatedAt)
 VALUES ('ci_biz_waiting','CI-WAITING','fixture-waiting','ci_biz_hotspot','ci_biz_router','ci_biz_agent','WAITING','different','CI-BATCH','2099-01-01',NOW()),
 ('ci_biz_sold','CI-SOLD','fixture-sold','ci_biz_hotspot','ci_biz_router','ci_biz_agent','SOLD','different','CI-BATCH','2099-01-01',NOW());
INSERT INTO pppoe_profiles (id,name,price,downloadSpeed,uploadSpeed,groupName,rateLimit,ipPoolName,isActive,updatedAt)
 VALUES ('ci_biz_ppp','CI 20M',1800,20,5,'ci-biz-group','5M/20M','ci-biz-pool',1,NOW());
INSERT INTO pppoe_areas (id,name,description,isActive,updatedAt) VALUES ('ci_biz_area','CI Area','fixture area',1,NOW());
INSERT INTO pppoe_users (id,username,password,name,phone,profileId,routerId,areaId,status,balance,subscriptionType,autoIsolationEnabled,autoRenewal,discount,installationPhotos,updatedAt)
 VALUES ('ci_biz_sub','ci-biz-subscriber','fixture-password','CI Subscriber','000000002','ci_biz_ppp','ci_biz_router','ci_biz_area','inactive',12345,'POSTPAID',0,0,125,'["/uploads/ci-worker-marker.txt"]',NOW());
INSERT INTO admin_users (id,username,password,name,role,isActive,area_id,collector_router_ids,updatedAt)
 VALUES ('ci_biz_admin','ci-biz-admin','fixture-not-a-real-login','CI Collector','COLLECTOR',0,'ci_biz_area','["ci_biz_router"]',NOW());
INSERT INTO permissions (id,`key`,name,category,isActive,updatedAt)
 VALUES ('ci_biz_permission','ci.fixture.custom','CI Fixture','CI_FIXTURE',1,NOW());
INSERT INTO user_permissions (id,userId,permissionId) VALUES ('ci_biz_grant','ci_biz_admin','ci_biz_permission');
INSERT INTO invoices (id,invoiceNumber,userId,amount,status,dueDate,paidAt,notes,updatedAt)
 VALUES ('ci_biz_invoice_paid','CI-PAID','ci_biz_sub',1800,'PAID','2099-01-01','2026-01-01','fixture paid',NOW()),
 ('ci_biz_invoice_due','CI-DUE','ci_biz_sub',1900,'PENDING','2099-02-01',NULL,'fixture debt',NOW());
INSERT INTO payments (id,invoiceId,amount,method,status,notes) VALUES ('ci_biz_payment','ci_biz_invoice_paid',1800,'cash','success','fixture paid');
INSERT INTO transaction_categories (id,name,type,description,updatedAt) VALUES ('ci_biz_category','CI income','INCOME','fixture category',NOW());
INSERT INTO transactions (id,categoryId,type,amount,description,reference,pppoe_user_id,updatedAt) VALUES ('ci_biz_transaction','ci_biz_category','INCOME',1800,'fixture transaction','CI-PAID','ci_biz_sub',NOW());
INSERT INTO companies (id,name,timezone,customerIdPrefix,bankAccounts,footerAdmin,gracePeriodDays,isolationEnabled,pppoeRenewalDaysBefore,updatedAt)
 VALUES ('ci_biz_company','CI Company','Asia/Aden','CI-','[]','fixture custom footer',4,0,6,NOW());
INSERT INTO voucher_templates (id,name,htmlTemplate,isDefault,isActive,updatedAt) VALUES ('ci_biz_template','CI Template','<div>fixture design</div>',0,1,NOW());
INSERT INTO map_settings (id,defaultLat,defaultLon,defaultZoom,mapTheme,followRoad,updatedAt) VALUES ('ci_biz_map',15.0,48.0,12,'default',1,NOW());
INSERT INTO radacct (acctsessionid,acctuniqueid,username,nasipaddress,acctstarttime,acctstoptime,acctsessiontime,acctinputoctets,acctoutputoctets,calledstationid,callingstationid,acctterminatecause,framedipaddress)
 VALUES ('ci-biz-session','ci_biz_accounting','ci-biz-subscriber','192.0.2.10','2026-01-01 00:00:00','2026-01-01 01:00:00',3600,123456789,987654321,'ci','ci','User-Request','192.0.2.11');
COMMIT;
SQL
  fingerprint >"$state/business.sha256"
  echo 'PASS: seeded 19 business records across 17 real tables and saved value fingerprint.'
  ;;
verify)
  [ -s "$state/business.sha256" ]
  [ "$(fingerprint)" = "$(cat "$state/business.sha256")" ] || { echo 'Business data changed during recovery/update; reject acceptance.' >&2;exit 1; }
  echo 'PASS: business value fingerprint unchanged: packages, waiting/sold cards, router, agent balance, PPPoE subscriber, admin grant, paid/due invoices, payment, transaction, company settings, template, map and accounting history.'
  ;;
*) exit 2;;
esac
