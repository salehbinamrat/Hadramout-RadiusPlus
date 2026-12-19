-- Synthetic non-routable lab identity. No password attribute is provisioned in RADIUS.
START TRANSACTION;
SET @stamp = '2026-10-15 12:00:00.123';
INSERT INTO pppoe_profiles (id,name,price,downloadSpeed,uploadSpeed,groupName,updatedAt)
VALUES ('p5-plan','خطة المختبر',3000,8,2,'p5-lab',@stamp);
INSERT INTO pppoe_users (id,username,name,phone,password,status,profileId,balance,updatedAt)
VALUES ('p5-user','p5-test','مشترك تجريبي','','','isolated','p5-plan',4000,@stamp);
INSERT INTO invoices (id,invoiceNumber,userId,amount,invoiceType,status,paymentMethod,paidAt,dueDate,updatedAt)
VALUES ('p5-i1','P5-001','p5-user',3000,'TOPUP','PAID','cash',@stamp,@stamp,@stamp),
       ('p5-i2','P5-002','p5-user',1200,'TOPUP','PENDING',NULL,NULL,@stamp,@stamp);
INSERT INTO payments (id,invoiceId,amount,method,status,paidAt)
VALUES ('p5-payment','p5-i1',3000,'cash','completed',@stamp);
INSERT INTO transaction_categories (id,name,type,updatedAt)
VALUES ('p5-income','شحن المختبر','INCOME',@stamp);
INSERT INTO transactions (id,categoryId,type,amount,description,reference,pppoe_user_id,updatedAt)
VALUES ('p5-entry','p5-income','INCOME',3000,'شحن تجريبي','INV-P5-001','p5-user',@stamp);
INSERT INTO voucher_templates (id,name,htmlTemplate,visualConfig,updatedAt)
VALUES ('p5-print','قالب حضرموت','<p dir="rtl">بطاقة {{code}}</p>','{"width":58,"color":"#721c36"}',@stamp);
INSERT INTO hotspot_profiles (id,name,costPrice,sellingPrice,speed,validityUnit,validityValue,voucherTemplateId,updatedAt)
VALUES ('p5-wifi','باقة مختبرية',90,150,'2M/2M','HOURS',3,'p5-print',@stamp);
INSERT INTO hotspot_vouchers (id,code,profileId,status,firstLoginAt,batchCode,snapshot_cost_price,snapshot_selling_price,updatedAt)
VALUES ('p5-v1','P5-TEST-A','p5-wifi','WAITING',NULL,'P5-LAB',80,125,@stamp),
       ('p5-v2','P5-TEST-B','p5-wifi','EXPIRED',@stamp,'P5-LAB',80,125,@stamp);
INSERT INTO radcheck (username,attribute,op,value) VALUES ('p5-test','Simultaneous-Use',':=','1');
INSERT INTO radreply (username,attribute,op,value) VALUES ('p5-test','Session-Timeout',':=','3600');
INSERT INTO radusergroup (username,groupname,priority) VALUES ('p5-test','p5-lab',1);
INSERT INTO radacct (acctsessionid,acctuniqueid,username,nasipaddress,calledstationid,callingstationid,
  acctterminatecause,framedipaddress,acctstarttime,acctupdatetime,acctstoptime,acctsessiontime,acctinputoctets,acctoutputoctets)
VALUES ('p5-session','p5-unique','p5-test','192.0.2.1','lab','02:00:00:00:00:05','User-Request','192.0.2.2',
  @stamp,@stamp+INTERVAL 120 SECOND,@stamp+INTERVAL 120 SECOND,120,4294967303,8589934599);
COMMIT;
