import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { requireGlobalOperation } from '@/server/middleware/operation-access'
import { workloadGuard } from '@/server/runtime/workload-guard'
import { withScratchFile } from '@/server/crypto/backup-stream'
import { liveSchema, verifyCopy, withRestoreWorkspace } from '@/server/services/backup-mariadb'
import { InvalidArchive, saveBackupUpload } from '@/server/services/backup-upload'
import { logActivity } from '@/server/services/activity-log.service'

export const maxDuration = 300

/** Rehearse .sql, .sql.gz and .sql.gz.enc uploads. Cutover is an offline operation. */
export async function POST(request: NextRequest) {
  const auth = await requireGlobalOperation(requirePermission('settings.edit'))
  if (!auth.authorized) return auth.response
  const actor = { userId: auth.userId, username: auth.session?.user?.name || auth.userId,
    action: 'backup_restore_preview', module: 'system' as const, request }
  const lease = workloadGuard.acquire('db_backup', auth.userId)
  if (!lease.acquired) return NextResponse.json(
    { success: false, error: lease.messageAr },
    { status: 429, headers: { 'Retry-After': String(lease.retryAfterSeconds ?? 15) } },
  )
  try {
    const proof = await withRestoreWorkspace(dir => withScratchFile(dir, async file => {
      const suffix = await saveBackupUpload(request, dir, file)
      return verifyCopy(dir, file, suffix, await liveSchema())
    }))
    const message = 'نجح الاستيراد في قاعدة اختبار معزولة. لم تُستبدل بيانات الخادم.'
    await logActivity({ ...actor, description: message, status: 'success', metadata: proof })
    return NextResponse.json({ success: true, applied: false, verified: true, message, ...proof },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const message = error instanceof InvalidArchive
      ? 'أرفق ملف SQL أو GZ أو ENC واحدًا صالحًا.'
      : 'فشل فحص الاستعادة المعزول. راجع سلامة النسخة وتوافق المخطط وإعداد MariaDB. لم تُستبدل البيانات.'
    await logActivity({ ...actor, description: message, status: 'error' })
    return NextResponse.json({ success: false, verified: false, applied: false, error: message },
      { status: error instanceof InvalidArchive ? 400 : 422 })
  } finally {
    lease.release?.()
  }
}
