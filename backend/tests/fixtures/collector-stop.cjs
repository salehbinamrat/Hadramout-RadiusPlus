// Standalone worker for the disposable reconciliation lab only.
'use strict'
const assert = require('node:assert/strict')
const url = new URL(process.env.DATABASE_URL)
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes')
assert.equal(process.env.TEST_DATABASE_URL, url.href)
assert.equal(url.host, '127.0.0.1:3306')
assert.equal(url.pathname, '/phase4_reconcile')
const [mode, target] = process.argv.slice(2)
assert.ok(['fail', 'exit'].includes(mode))
assert.match(target, /^[0-9a-f-]{36}-02$/)
const path = require.resolve('@/server/services/billing/invoice-income.service')
const real = require(path)
require.cache[path].exports = {
  ...real,
  async recordInvoiceIncome(client, income) {
    if (income.invoiceNumber !== target) return real.recordInvoiceIncome(client, income)
    if (mode === 'fail') throw new Error('Synthetic write failure')
    // Exit after the database accepted the insert but before commit.
    assert.equal(await real.recordInvoiceIncome(client, income), true)
    process.exit(75)
  },
}
const reminder = require.resolve('@/server/services/billing/regulatory-report.service')
require.cache[reminder] = { id: reminder, filename: reminder, loaded: true,
  exports: { remindRegulatoryDeadline: async () => {} } }
const { runFinancialReconciliation } = require('../../src/server/cron/financial-reconciliation')
runFinancialReconciliation().then(() => process.exit(0), err => {
  process.exit(err.message === 'COLLECTOR_LEDGER_INCOMPLETE' ? 74 : 1)
})
