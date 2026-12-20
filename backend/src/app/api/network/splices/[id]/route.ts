import { NextResponse } from 'next/server';

// The splice collection is retired. A saved detail URL must not read or release existing cores.
export async function GET() {
  return NextResponse.json({
    success: false,
    disabled: true,
    error: 'وحدة الألياف البصرية (Splices) معطّلة ومستبعدة في نسخة حضرموت RADIUS.',
  }, { status: 410 });
}

export async function DELETE() {
  return GET();
}
