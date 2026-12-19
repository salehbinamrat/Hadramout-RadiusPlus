"""Exercise the project's SQL backup options against a separate, newly created database."""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import time

SOURCE = 'phase5_live'
TARGET = 'phase5_restore'
CLIENT = ['--no-defaults', '--protocol=socket', '--user=root', '--default-character-set=utf8mb4']
EVIDENCE = Path('/var/lib/phase5a/evidence/database.json')
REPORT = {'ok': False, 'restoreMs': 0, 'stage': 'preflight'}


def require(condition, check):
    if not condition:
        raise ValueError(check)


def execute(command, data=b''):
    # Never log SQL, account fields or client diagnostics in a CI artifact.
    result = subprocess.run(command, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        error = re.search(rb'ERROR ([0-9]+)(?: .*?at line ([0-9]+))?', result.stderr)
        if error:
            REPORT['sqlError'] = int(error[1])
            if error[2]:
                REPORT['sqlLine'] = int(error[2])
        raise ValueError('client exit ' + str(result.returncode))
    return result.stdout


def query(database, sql):
    return execute(['mariadb', *CLIENT, '--batch', '--skip-column-names', database],
                   sql.encode()).decode().splitlines()


def rows(database):
    # Compare every row, not just row counts. One INSERT per row; sort even tables without a key.
    raw = execute(['mariadb-dump', *CLIENT, '--no-create-info', '--compact', '--skip-triggers',
                   '--skip-extended-insert', '--hex-blob', '--single-transaction', database])
    return sorted(raw.splitlines())


def structure(database):
    return query(database, """
        SELECT table_name,column_name,ordinal_position,column_type,is_nullable,column_default,extra,
               character_set_name,collation_name
        FROM information_schema.columns WHERE table_schema=database() ORDER BY table_name,ordinal_position;
        SELECT table_name,index_name,non_unique,seq_in_index,column_name,sub_part
        FROM information_schema.statistics WHERE table_schema=database() ORDER BY table_name,index_name,seq_in_index;
        SELECT table_name,constraint_name,referenced_table_name,update_rule,delete_rule
        FROM information_schema.referential_constraints WHERE constraint_schema=database()
        ORDER BY table_name,constraint_name;
        SELECT trigger_name,event_manipulation,event_object_table,action_timing,definer
        FROM information_schema.triggers WHERE trigger_schema=database() ORDER BY trigger_name;
    """)


def sample(database):
    return query(database, """
        SELECT balance FROM pppoe_users WHERE id='p5-user' AND name='مشترك تجريبي';
        SELECT i.invoiceNumber,i.status,i.amount,COALESCE(p.amount,0),COALESCE(t.amount,0)
        FROM invoices i LEFT JOIN payments p ON p.invoiceId=i.id AND p.status='completed'
        LEFT JOIN transactions t ON t.reference=CONCAT('INV-',i.invoiceNumber)
          AND t.pppoe_user_id=i.userId AND t.type='INCOME'
        WHERE i.userId='p5-user' ORDER BY i.invoiceNumber;
        SELECT v.code,v.status,v.snapshot_selling_price,h.sellingPrice
        FROM hotspot_vouchers v JOIN hotspot_profiles h ON v.profileId=h.id
        JOIN voucher_templates t ON t.id=h.voucherTemplateId
        WHERE t.name='قالب حضرموت' AND BINARY t.htmlTemplate='<p dir="rtl">بطاقة {{code}}</p>'
          AND JSON_VALUE(t.visualConfig,'$.width')=58 ORDER BY v.code;
        SELECT c.value,r.value,g.groupname,a.acctinputoctets,a.acctoutputoctets
        FROM radacct a JOIN radcheck c USING(username) JOIN radreply r USING(username)
        JOIN radusergroup g USING(username) WHERE a.acctuniqueid='p5-unique'
          AND c.attribute='Simultaneous-Use' AND r.attribute='Session-Timeout';
    """)


def elapsed(start):
    return (time.monotonic_ns() - start + 999999) // 1000000


def drill():
    require(query(SOURCE, "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name='phase5_restore'") == ['0'],
            'destination already exists')
    migrations = sorted(p.parent.name for p in Path('backend/prisma/migrations').glob('*/migration.sql'))
    done = query(SOURCE, 'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')
    require(migrations and sorted(done) == migrations, 'migration mismatch')
    tables = query(SOURCE, 'SHOW TABLES')
    require(all(re.fullmatch('[A-Za-z0-9_]+', table) for table in tables), 'unexpected table')
    empty = ';'.join(f'SELECT EXISTS(SELECT 1 FROM `{table}` LIMIT 1)' for table in tables if table != '_prisma_migrations')
    require(query(SOURCE, empty) == ['0'] * (len(tables)-1), 'nonempty source')
    REPORT.update(tables=len(tables), migrations=len(migrations), stage='seed')
    query(SOURCE, Path(__file__).with_name('database-fixtures.sql').read_text(encoding='utf8'))
    expected = [
        '4000', 'P5-001\tPAID\t3000\t3000\t3000', 'P5-002\tPENDING\t1200\t0\t0',
        'P5-TEST-A\tWAITING\t125\t150', 'P5-TEST-B\tEXPIRED\t125\t150', '1\t3600\tp5-lab\t4294967303\t8589934599',
    ]
    require(sample(SOURCE) == expected, 'unexpected fixtures')
    original = rows(SOURCE)
    schema = structure(SOURCE)
    REPORT['stage'] = 'snapshot'
    start = time.monotonic_ns()
    # Mirrors backup.service.ts. No database selector or destructive DDL in the dump.
    backup = execute(['mariadb-dump', *CLIENT, '--single-transaction', '--routines', '--triggers',
                      '--skip-add-drop-table', '--hex-blob', SOURCE])
    REPORT.update(backupMs=elapsed(start), dumpBytes=len(backup))
    require(backup and not re.search(rb'^(?:USE |(?:DROP|CREATE|ALTER) DATABASE )', backup, re.M | re.I),
            'unexpected database directive')
    REPORT['stage'] = 'later-write'
    query(SOURCE, """
        START TRANSACTION;
        UPDATE pppoe_users SET balance=balance+1200 WHERE id='p5-user';
        UPDATE invoices SET status='PAID',paymentMethod='cash',paidAt=NOW(3) WHERE id='p5-i2';
        INSERT INTO payments (id,invoiceId,amount,method,status)
        VALUES ('p5-later','p5-i2',1200,'cash','completed');
        INSERT INTO transactions (id,categoryId,type,amount,description,reference,pppoe_user_id,updatedAt)
        VALUES ('p5-later','p5-income','INCOME',1200,'شحن لاحق','INV-P5-002','p5-user',NOW(3));
        COMMIT;
    """)
    later = ['5200', expected[1], 'P5-002\tPAID\t1200\t1200\t1200', *expected[3:]]
    require(sample(SOURCE) == later, 'source write failed')
    updated = rows(SOURCE)
    REPORT['stage'] = 'restore'
    start = time.monotonic_ns()
    query(SOURCE, 'CREATE DATABASE phase5_restore CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
    execute(['mariadb', *CLIENT, TARGET], backup)
    REPORT.update(restoreMs=elapsed(start), stage='compare')
    require(query(TARGET, 'SHOW TABLES') == tables, 'table mismatch')
    require(structure(TARGET) == schema, 'schema mismatch')
    require(rows(TARGET) == original, 'restored rows differ')
    require(sample(TARGET) == expected, 'restored samples differ')
    # The SQL dump preserves DEFINER but contains no grants. This new, disposable
    # schema must not grant its whole contents to the application's lab account.
    REPORT['stage'] = 'trigger-owner'
    triggers = query(TARGET, """
        SELECT trigger_name,definer FROM information_schema.triggers
        WHERE trigger_schema=database() AND event_object_table='radacct'
          AND action_timing='BEFORE' AND event_manipulation='UPDATE' ORDER BY trigger_name;
    """)
    require(triggers == [
        'hadramout_radacct_closed_start\tphase5@127.0.0.1',
        'hadramout_radacct_counters\tphase5@127.0.0.1',
    ], 'unexpected accounting trigger owner')
    query(TARGET, "GRANT SELECT,UPDATE,TRIGGER ON phase5_restore.radacct TO 'phase5'@'127.0.0.1'")
    REPORT['stage'] = 'radius'
    # A late accounting update must neither lower counters nor reopen a closed session.
    probe = query(TARGET, """
        START TRANSACTION;
        UPDATE radacct SET acctinputoctets=1,acctoutputoctets=2,acctstarttime=NOW(),acctstoptime=NULL,
          acctsessiontime=1 WHERE acctuniqueid='p5-unique';
        SELECT acctinputoctets,acctoutputoctets,acctsessiontime,acctstoptime IS NOT NULL,
          acctstarttime='2026-10-15 12:00:00.123' FROM radacct WHERE acctuniqueid='p5-unique';
        ROLLBACK;
    """)
    require(probe == ['4294967303\t8589934599\t120\t1\t1'], 'trigger mismatch')
    require(sample(SOURCE) == later and rows(SOURCE) == updated, 'later source write not preserved')
    REPORT.update(ok=True, stage='verified', allRowsMatch=True, schemaMatches=True, radiusTriggersVerified=True,
                  laterWritePreserved=True, sourceBalance=5200, restoredBalance=4000, invoices=2,
                  restoredPayments=1, sourcePayments=2, vouchers=2, linkedTemplates=1)


if __name__ == '__main__':
    marker = Path('/run/phase5a-lab')
    if os.geteuid() or socket.gethostname() != 'radiusplus-5a' or not marker.is_file() or marker.is_symlink():
        raise SystemExit(72)
    os.umask(0o077)
    EVIDENCE.parent.mkdir(parents=True, exist_ok=True)
    try:
        drill()
    except ValueError as exc:
        REPORT['failure'] = str(exc)
    finally:
        EVIDENCE.write_text(json.dumps(REPORT, sort_keys=True) + '\n', encoding='utf8')
    if not REPORT['ok']:
        if 'sqlError' in REPORT:
            print('CHECK sql_error_' + str(REPORT['sqlError']))
        raise SystemExit('Database drill failed at ' + REPORT['stage'])
