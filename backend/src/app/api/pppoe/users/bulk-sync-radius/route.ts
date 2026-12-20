import { maintainRadius } from '../_radius-maintenance';

export async function POST(request: Request) {
  return maintainRadius(request, false);
}
