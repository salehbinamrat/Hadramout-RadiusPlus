import { NextResponse } from 'next/server';

const DISABLED_RESPONSE = {
  success: false,
  disabled: true,
  error: 'وحدة الألياف البصرية (Splices) معطّلة ومستبعدة في نسخة حضرموت RADIUS.',
};

export async function GET() {
  return NextResponse.json(DISABLED_RESPONSE, { status: 410 });
}

export async function POST() {
  return NextResponse.json(DISABLED_RESPONSE, { status: 410 });
}

export async function PUT() {
  return NextResponse.json(DISABLED_RESPONSE, { status: 410 });
}

export async function DELETE() {
  return NextResponse.json(DISABLED_RESPONSE, { status: 410 });
}
