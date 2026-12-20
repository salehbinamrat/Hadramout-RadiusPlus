import { CronExpressionParser } from 'cron-parser'
import { NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { getAllScheduleConfigs, CRON_JOB_MAP } from '@/server/cron/jobs'
import { prisma } from '@/server/db/client'
import { safeErrorResponse } from '@/lib/api-response'

export async function GET() {
  const authCheck = await requirePermission('settings.cron', 'global')
  if (!authCheck.authorized) return authCheck.response

  try {
    const schedules = await getAllScheduleConfigs()
    return NextResponse.json({ success: true, schedules })
  } catch (error: any) {
    return safeErrorResponse(error)
  }
}

export async function PUT(request: Request) {
  const authCheck = await requirePermission('settings.cron', 'global')
  if (!authCheck.authorized) return authCheck.response

  try {
    const body = await request.json()
    const { jobType, schedule, enabled } = body

    if (typeof jobType !== 'string' || typeof schedule !== 'string' || (enabled !== undefined && typeof enabled !== 'boolean')) {
      return NextResponse.json({ error: 'jobType and schedule required' }, { status: 400 })
    }

    const def = CRON_JOB_MAP.get(jobType)
    if (!def) {
      return NextResponse.json({ error: `Unknown job type: ${jobType}` }, { status: 400 })
    }

    // Validate cron expression (basic check)
    const parts = schedule.trim().split(/\s+/)
    if (parts.length !== 5) {
      return NextResponse.json({ error: 'Invalid cron expression — must have 5 fields' }, { status: 400 })
    }

    try {
      CronExpressionParser.parse(schedule.trim(), { tz: 'UTC' }).next()
    } catch {
      return NextResponse.json({ error: 'جدول التشغيل غير صالح.' }, { status: 400 })
    }

    await prisma.cronScheduleConfig.upsert({
      where: { jobType },
      create: {
        jobType,
        schedule: schedule.trim(),
        enabled: enabled ?? def.defaultEnabled ?? true,
        updatedBy: authCheck.session.user?.email || 'admin',
      },
      update: {
        schedule: schedule.trim(),
        ...(enabled !== undefined && { enabled }),
        updatedBy: authCheck.session.user?.email || 'admin',
      },
    })

    return NextResponse.json({
      success: true,
      message: `Schedule for ${jobType} updated. Restart cron runner to apply.`,
    })
  } catch (error: any) {
    return safeErrorResponse(error)
  }
}

export async function DELETE(request: Request) {
  const authCheck = await requirePermission('settings.cron', 'global')
  if (!authCheck.authorized) return authCheck.response

  try {
    const { searchParams } = new URL(request.url)
    const jobType = searchParams.get('jobType')
    if (!jobType || !CRON_JOB_MAP.has(jobType)) return NextResponse.json({ error: 'jobType required' }, { status: 400 })

    await prisma.cronScheduleConfig.deleteMany({ where: { jobType } })

    return NextResponse.json({
      success: true,
      message: `${jobType} reverted to default schedule. Restart cron runner to apply.`,
    })
  } catch (error: any) {
    return safeErrorResponse(error)
  }
}
