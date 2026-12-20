import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { buildRadtestArgs } from '@/lib/radtest-args';
import { parseRadtestResponse } from '@/lib/radtest-response';

const execFileAsync = promisify(execFile);

export async function POST(req: Request) {
    const authCheck = await requireGlobalOperation(requirePermission('settings.edit'));
    if (!authCheck.authorized) return authCheck.response;
    try {
        const { username, password, nasIP, nasPort, secret } = await req.json();

        if (typeof username !== 'string' || typeof password !== 'string' ||
            typeof secret !== 'string' || (nasIP != null && typeof nasIP !== 'string')) {
            return NextResponse.json({ success: false, error: 'أدخل اسم المستخدم وكلمة المرور والمفتاح المشترك' }, { status: 400 });
        }
        let args: string[];
        try {
            args = buildRadtestArgs(username, password, nasIP ?? '127.0.0.1', nasPort == null ? 1812 : Number(nasPort), secret);
        } catch (error) {
            return NextResponse.json({ success: false, error: error instanceof Error ? error.message : 'بيانات الاختبار غير صالحة' }, { status: 400 });
        }

        // Execute radtest command — execFile with an argument array, no shell involved.
        const startTime = Date.now();
        let stdout = '';
        let stderr = '';
        let processFailed = false;
        let timedOut = false;

        try {
            const result = await execFileAsync('radtest', args, { timeout: 15000, maxBuffer: 256 * 1024 });
            stdout = result.stdout;
            stderr = result.stderr;
        } catch (error: any) {
            // radtest might return non-zero exit code on Access-Reject, which throws an error
            // We still want to parse the output
            processFailed = true;
            timedOut = error.killed === true;
            stdout = error.stdout || '';
            stderr = error.stderr || '';
        }

        const duration = Date.now() - startTime;
        return NextResponse.json({
            success: true,
            result: { ...parseRadtestResponse(stdout, stderr, processFailed, timedOut), duration }
        });

    } catch {
        console.error('RadTest failed before a confirmed response');
        return NextResponse.json(
            { success: false, error: 'تعذر تشغيل اختبار RADIUS' },
            { status: 500 }
        );
    }
}
