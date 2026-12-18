// Validate the admin list separately from the collector list: their API contracts differ.
export function validAdminPaymentProofs(value: unknown, filter: string): boolean {
  if (!['pending','approved','rejected'].includes(filter) || !Array.isArray(value)) return false;
  const seen = new Set<string>();
  return value.every(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    if (typeof item.id !== 'string' || !item.id || seen.has(item.id) || item.status !== filter || typeof item.amount !== 'number' || !Number.isFinite(item.amount)) return false;
    for (const key of ['invoice_id','invoice_number','proof_image','submitted_at','fullname','username','phone','collector_name','collector_username']) if (typeof item[key] !== 'string') return false;
    for (const key of ['reject_reason','reviewed_at']) if (item[key] !== null && typeof item[key] !== 'string') return false;
    seen.add(item.id);
    return true;
  });
}
