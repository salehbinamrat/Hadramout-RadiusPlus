import ManualInvoice from '../ManualInvoice';

export default async function PayManualPage({ params }: { params: Promise<{ token: string }> }) {
  return <ManualInvoice token={(await params).token} />;
}
