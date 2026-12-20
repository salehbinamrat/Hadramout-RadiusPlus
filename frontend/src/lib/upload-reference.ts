// Never render external or ambiguous upload references returned by an old record.
const upload = /^\/(?:api\/)?uploads\/(?:registrations|pppoe-customers\/(?:id-cards|installations)|tickets|topup-proofs|payment-proofs|payments)\/[A-Za-z0-9][\w.-]{0,180}\.(?:png|jpe?g|webp|gif|pdf)$/i;
const inlineImage = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+=*$/i;

export function uploadReference(value?: string | null, receiptFilename = false): string | undefined {
  if (!value) return;
  const path = receiptFilename && !value.includes('/') ? `/uploads/payment-proofs/${value}` : value;
  if (upload.test(path)) return path.startsWith('/api/') ? path : `/api${path}`;
}

export function uploadImage(value?: string | null, receiptFilename = false) {
  if (value && inlineImage.test(value)) return value;
  const ref = uploadReference(value, receiptFilename);
  if (ref && !ref.toLowerCase().endsWith('.pdf')) return ref;
}
