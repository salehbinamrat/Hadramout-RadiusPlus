import { NextResponse } from 'next/server';
export const dynamic='force-dynamic';
export function GET(){
  return NextResponse.json({commit:process.env.NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT||'unknown'},{headers:{'Cache-Control':'no-store'}});
}
