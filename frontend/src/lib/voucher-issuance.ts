// The browser checkpoints only the original options and confirmed counts.
// RADIUS rows, voucher codes and the authoritative receipt stay on the server.
export interface VoucherIssueDraft {
  operatorId: string;
  batchCode: string;
  confirmed: number;
  pdfTemplateId?: string;
  stockOnly?: boolean;
  totalQuantity: number;
  options: {
    allRadius?: boolean; extraRouterIds?: string[];
    profileId: string; routerId: string; agentId: string; assignmentSnapshot?: string; codeLength: number;
    prefix: string; voucherType: string; codeType: string; lockMac?: boolean;
  };
}

export interface VoucherIssueReceipt {
  part: number; batchCode: string; count: number; totalQuantity: number;
  issued: number; remaining: number; replayed: boolean;
}

const SIZE = 2000;
export function issueStoragePrefix(operatorId: string) {
  return 'voucher-issue-v1:' + encodeURIComponent(operatorId) + ':';
}

export function loadVoucherDrafts(storage: Storage, operatorId: string): VoucherIssueDraft[] {
  const prefix = issueStoragePrefix(operatorId);
  const drafts: VoucherIssueDraft[] = [];
  for (let n = 0; n < storage.length; n++) {
    const key = storage.key(n);
    if (!key?.startsWith(prefix)) continue;
    try {
      const draft: VoucherIssueDraft = JSON.parse(storage.getItem(key) ?? 'null');
      if (draft?.operatorId !== operatorId || key !== prefix + draft.batchCode ||
          !/^BATCH-[0-9a-f]{24}$/.test(draft.batchCode) ||
          typeof draft.options?.profileId !== 'string' || !draft.options.profileId ||
          !Number.isInteger(draft.totalQuantity) || draft.totalQuantity < 1 || draft.totalQuantity > 25000 ||
          !Number.isInteger(draft.confirmed) || draft.confirmed < 0 || draft.confirmed % SIZE !== 0 ||
          draft.confirmed >= draft.totalQuantity) continue;
      drafts.push(draft);
    } catch { /* Ignore a corrupt record without discarding the other batches. */ }
  }
  return drafts;
}

export async function issueVoucherParts(
  draft: VoucherIssueDraft,
  post: (body: VoucherIssueDraft['options'] & {
    batchCode: string; quantity: number; totalQuantity: number; part: number;
  }) => Promise<VoucherIssueReceipt>,
  checkpoint: (draft: VoucherIssueDraft) => void,
) {
  const { batchCode, totalQuantity } = draft;
  const { lockMac = false, ...options } = draft.options;
  if (lockMac !== false) throw new Error('لا يمكن استئناف دفعة تطلب ربط الكرت بأول جهاز. راجع الكروت الصادرة قبل إنشاء دفعة جديدة.');
  let issued = draft.confirmed;
  while (issued < totalQuantity) {
    const part = 1 + issued / SIZE;
    const quantity = Math.min(totalQuantity - issued, SIZE);
    const receipt = await post({ ...options, batchCode, part, totalQuantity, quantity });
    // A replay can acknowledge several already committed parts. Do not accumulate counts locally.
    if (receipt.batchCode !== batchCode || receipt.part !== part || receipt.count !== quantity ||
        receipt.totalQuantity !== totalQuantity || !Number.isInteger(receipt.issued) ||
        receipt.issued < issued + quantity || receipt.issued > totalQuantity ||
        (receipt.issued !== totalQuantity && receipt.issued % SIZE !== 0) ||
        receipt.remaining !== totalQuantity - receipt.issued) {
      throw new Error('تعذّر مطابقة تأكيد الجزء مع الدفعة. أعد المحاولة بنفس رقم الدفعة.');
    }
    issued = receipt.issued;
    checkpoint({ ...draft, confirmed: issued });
  }
}
