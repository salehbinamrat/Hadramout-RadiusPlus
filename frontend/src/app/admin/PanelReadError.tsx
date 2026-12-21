'use client';

type ReadState = { dataUpdatedAt: number; isFetching: boolean; refetch: () => Promise<unknown> };

export default function PanelReadError({ query, name }: { query: ReadState; name: string }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 p-3 text-sm">
      <div>
        <p>تعذّر تحميل {name}</p>
        {query.dataUpdatedAt > 0 && <p className="text-xs text-muted-foreground">
          آخر قراءة ناجحة بتوقيت عدن {new Date(query.dataUpdatedAt).toLocaleString('ar-YE',{timeZone:'Asia/Aden'})}
        </p>}
      </div>
      <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}
        className="ao-focus ms-auto min-h-11 rounded-lg border px-3 font-semibold">
        {query.isFetching ? 'جارٍ التحديث…' : 'إعادة المحاولة'}
      </button>
    </div>
  );
}
