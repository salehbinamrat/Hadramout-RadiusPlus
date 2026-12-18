import CollectorPortalLayout from '../CollectorPortalLayout';

// Same typeface as the admin and customer apps (DESIGN.md): large x-height and
// clearly distinct figures for rupiah amounts and invoice numbers. Type
// follows the panel's root size; control heights are set in px.
// Reuse the variable font loaded by the root layout, including weight 800.

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="font-sans">
      <CollectorPortalLayout>{children}</CollectorPortalLayout>
    </div>
  );
}
