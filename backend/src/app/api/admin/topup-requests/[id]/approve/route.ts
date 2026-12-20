import type { NextRequest } from 'next/server';
import { review } from '../../review';

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return review((await params).id, 'SUCCESS');
}
