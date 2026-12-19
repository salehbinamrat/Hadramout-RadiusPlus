export type PrintChunkStatus = "pending" | "rendered" | "opened" | "confirmed" | "failed" | "cancelled"

export function nextPrintChunk<T extends { status: PrintChunkStatus }>(chunks: T[], format: "html" | "csv") {
  // An operator must resolve a preview before the main action advances.
  if (format === "html") {
    const opened = chunks.find((chunk) => chunk.status === "opened")
    if (opened) return opened
  }
  return chunks.find((chunk) =>
    chunk.status === "pending" || chunk.status === "failed" ||
    (format === "html" && chunk.status === "rendered")
  )
}

/** Call directly from a click. Pop-up blockers reject window.open after an awaited fetch. */
export async function showVoucherPreview(
  load: () => Promise<Response>,
  expectedCount: number,
  onOpened: (attemptId: string) => Promise<void>,
) {
  const popup = window.open("", "_blank", "width=1024,height=780")
  if (!popup || popup.closed) {
    throw new Error("حظر المتصفح نافذة الطباعة. اسمح بالنوافذ المنبثقة وأعد فتح الجزء نفسه.")
  }

  try {
    popup.opener = null
    popup.document.body.textContent = "جارٍ تجهيز الكروت للطباعة…"
    const res = await load()
    const payload = await res.json().catch(() => null)
    if (!res.ok) throw new Error(payload?.error || "تعذر تجهيز هذا الجزء.")
    const attemptId = res.headers.get("X-Print-Attempt")
    if (!attemptId || !payload?.success || typeof payload.html !== "string" ||
        !payload.html.trim() || payload.count !== expectedCount) {
      throw new Error("تعذر التحقق من عدد الكروت أو محتوى المعاينة. أعد المحاولة.")
    }
    if (popup.closed) throw new Error("أغلقت نافذة المعاينة. أعد فتح الجزء نفسه.")
    popup.document.open()
    popup.document.write(payload.html)
    popup.document.close()
    await Promise.all([
      popup.document.fonts.ready,
      ...Array.from(popup.document.images ?? []).map(image => image.decode()),
    ])
    if (popup.closed) throw new Error("أغلقت نافذة المعاينة. أعد فتح الجزء نفسه.")
    await onOpened(attemptId)
    if (popup.closed) throw new Error("أغلقت نافذة المعاينة قبل الطباعة. أعد فتح الجزء نفسه.")
    popup.focus()
    popup.print()
    // print() returns even when cancelled. Only the operator may confirm the output.
  } catch (error) {
    if (!popup.closed) popup.close()
    throw error
  }
}
