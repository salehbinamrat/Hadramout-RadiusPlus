import { NextResponse } from 'next/server';

const DISABLED_RESPONSE = {
  success: false,
  disabled: true,
  error: 'وحدة المناوبات معطّلة ومستبعدة وفق سياسة حضرموت RADIUS مع الحفاظ على البيانات التاريخية.',
};

export async function GET() {
  return NextResponse.json(DISABLED_RESPONSE, { status: 410 });
}

export async function POST() {
  return NextResponse.json(DISABLED_RESPONSE, { status: 410 });
}
