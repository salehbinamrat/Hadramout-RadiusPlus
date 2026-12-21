export type PrintJobFormat = "html" | "csv" | "pdf" | "xlsx"
export type PrintChunkStatus = "pending" | "rendered" | "opened" | "confirmed" | "failed" | "cancelled"

export function nextPrintChunk<T extends { status: PrintChunkStatus }>(chunks: T[], format: PrintJobFormat) {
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

export function printFailure(status: number, detail?: string) {
  if (detail) return detail
  if (status === 401 || status === 403) return "تعذر التحقق من الجلسة أو صلاحية الطباعة. راجع تسجيل الدخول."
  if (status === 413) return "حجم الجزء كبير. اختر عددًا أقل من الكروت لكل جزء."
  if (status === 429) return "الطباعة مشغولة حاليًا. انتظر قليلًا وأعد فتح الجزء نفسه."
  return "تعذّر استلام الجزء من الخادم (HTTP " + status + "). راجع حالة المهمة وأعد فتح الجزء نفسه."
}

export async function readVoucherFile(res: Response, format: Exclude<PrintJobFormat, "html">) {
  const mime = { csv: "text/csv", pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }
  if (!res.ok || res.headers.get("content-type")?.split(";")[0] !== mime[format]) {
    const payload = await res.json().catch(() => null)
    throw new Error(printFailure(res.status, payload?.error))
  }
  const blob = await res.blob()
  if (!blob.size) throw new Error("الملف فارغ. أعد تنزيل الجزء نفسه.")
  return blob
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
    if (!res.ok) throw new Error(printFailure(res.status, payload?.error))
    const attemptId = res.headers.get("X-Print-Attempt")
    if (!attemptId || !payload?.success || typeof payload.html !== "string" ||
        !payload.html.trim() || payload.count !== expectedCount) {
      throw new Error("تعذر التحقق من عدد الكروت أو محتوى المعاينة. أعد المحاولة.")
    }
    if (popup.closed) throw new Error("أغلقت نافذة المعاينة. أعد فتح الجزء نفسه.")
    popup.document.open()
    popup.document.write(payload.html)
    popup.document.close()
    // The shared raster layer lives in CSS, outside document.images. Wait for
    // the actual data URL to decode before opening the operating system dialog.
    const layers = popup.document.querySelectorAll?.<HTMLElement>(".hr-bg-layer") ?? []
    const unique = new Map(Array.from(layers, layer => [layer.className, layer] as const))
    const backgrounds = Array.from(unique.values(), layer => popup.getComputedStyle(layer).backgroundImage)
    await Promise.all([
      ...Array.from(backgrounds, async value => {
        const url = /^url\("(data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+)"\)$/.exec(value)?.[1]
        if (!url) throw new Error("لم تُحمّل خلفية القالب. راجع صورة الباقة قبل طباعة الجزء.")
        const image = popup.document.createElement("img")
        image.src = url
        await image.decode().catch(() => { throw new Error("تعذّرت قراءة صورة القالب. أعد حفظ الخلفية في المصمم.") })
      }),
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
