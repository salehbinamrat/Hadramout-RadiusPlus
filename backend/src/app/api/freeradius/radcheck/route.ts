import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';

const unavailable = () => NextResponse.json({success:false,error:'تعذر الوصول إلى سجلات المصادقة.'},{status:503});
const invalid = (error:string) => NextResponse.json({success:false,error},{status:400});

export async function GET(req: Request) {
    const authCheck = await requireGlobalOperation(requirePermission('settings.view'));
    if (!authCheck.authorized) return authCheck.response;
    try {
        const {searchParams} = new URL(req.url);
        const search = searchParams.get('search') || '';
        const page = Number(searchParams.get('page') || '1');
        const limit = Number(searchParams.get('limit') || '10');
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500 || !Number.isSafeInteger((page-1)*limit)) {
            return invalid('رقم الصفحة أو حجمها غير صالح.');
        }
        const where = search ? {username:{contains:search}} : {};
        const [data,total] = await Promise.all([
            prisma.radcheck.findMany({where,skip:(page-1)*limit,take:limit,orderBy:{id:'desc'}}),
            prisma.radcheck.count({where}),
        ]);
        return NextResponse.json({success:true,data,total,page,limit});
    } catch {
        // Never substitute a real record ID with fabricated data; never log credentials.
        console.error('[RadCheck] list failed');
        return unavailable();
    }
}

export async function POST(req: Request) {
    const authCheck = await requireGlobalOperation(requirePermission('settings.edit'));
    if (!authCheck.authorized) return authCheck.response;
    let body: unknown;
    try { body = await req.json(); } catch { return invalid('بيانات الطلب غير صالحة.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid('بيانات الطلب غير صالحة.');
    const {username,attribute,op,value} = body as Record<string,unknown>;
    if (typeof username !== 'string' || !username || username.length>64 ||
        typeof attribute !== 'string' || !attribute || attribute.length>64 ||
        typeof op !== 'string' || !op || op.length>2 ||
        typeof value !== 'string' || value.length>253) return invalid('تحقق من اسم المستخدم والسمة والمعامل والقيمة.');
    try {
        const data = await prisma.radcheck.create({data:{username,attribute,op,value}});
        return NextResponse.json({success:true,data});
    } catch {
        console.error('[RadCheck] create failed');
        return unavailable();
    }
}

export async function DELETE(req: Request) {
    const authCheck = await requireGlobalOperation(requirePermission('settings.edit'));
    if (!authCheck.authorized) return authCheck.response;
    const id = Number(new URL(req.url).searchParams.get('id'));
    if (!Number.isSafeInteger(id) || id<1 || id>2147483647) return invalid('معرّف السجل غير صالح.');
    try {
        await prisma.radcheck.delete({where:{id}});
        return NextResponse.json({success:true});
    } catch(error) {
        if (error && typeof error==='object' && 'code' in error && error.code==='P2025')
            return NextResponse.json({success:false,error:'السجل غير موجود.'},{status:404});
        console.error('[RadCheck] delete failed');
        return unavailable();
    }
}
