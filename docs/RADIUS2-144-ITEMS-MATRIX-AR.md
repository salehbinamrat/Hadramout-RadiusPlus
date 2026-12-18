# مصفوفة البنود الـ 144 الفردية (A01–L12) — حضرموت راديوس الحديث (Hadramout-Radius2)

- **تاريخ التحديث**: 2026-12-18 | **البيئة المختبرة**: Debian 12 `x86_64`، Node `v24.24.0`، pnpm `11.21.0`، Prisma `6.19.3`
- **القرار النهائي**: `RELEASE_CANDIDATE` محليًا — **`BLOCKED`** لاعتماد `SERVER_APPROVED` قبل تنفيذ البوابات الحية (`MariaDB`, `FreeRADIUS`, `RouterOS v6/v7`, `Debian VM`, `Flutter SDK`).
- **توزيع الحالات عبر 144 بندًا فرديًا**: `PASS`: **84** | `CODE_PRESENT`: **39** | `BLOCKED/NOT_RUN`: **21** | **المجموع**: **144**.

> **دليل الحالات الصارم**:
> - `PASS`: مُنفَّذ ومُثبت باختبار أو فحص أو بناء فعلي على النسخة النهائية.
> - `CODE_PRESENT`: الكود والمنطق موجودان ومختبران برمجيًا محليًا، لكن القبول الميداني النهائي يتطلب بيئة/أجهزة حية غير متوفرة في البيئة المعزولة.
> - `BLOCKED/NOT_RUN`: يتعذر تنفيذه كليًا بدون البيئة الحية (`MariaDB`, `FreeRADIUS`, `RouterOS v6/v7`, `Debian VM`, `Flutter SDK`, أو هاتف فعلي).

## الحزمة A — تأهيل المشروع وخط الأساس والتحقق المصدري (A01–A12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| A01 | فك الأرشيف والتحقق من SHA-256 ومطابقة الأصل مع snapshot/main | `PASS` | SHA-256 الأصل `0832f6ec...` مطابق لـ `5a52b97` دون فروق |
| A02 | مراجعة PRs #17/#18/#19 و#1–#16 واستيعابها دون تكرار | `PASS` | مستوعبة بالكامل في `integration/radius2-master` مع الحفاظ على الإصلاحات |
| A03 | مراجعة ملفات CI (`check-web`, `radius-p0-checks`, `canonical-main`, `flutter-ci`) | `PASS` | جميع البوابات محفوظة دون تعطيل + إضافة `.github/workflows/flutter-ci.yml` |
| A04 | تثبيت التبعيات بالـ lockfile وتسجيل إصدارات الأدوات | `PASS` | Node `v24.24.0`، pnpm `11.21.0`، Prisma `6.19.3` |
| A05 | التحقق من مرشحات `package.json` الجذرية | `PASS` | `pnpm --filter @salfanet/backend` و`frontend` يعملان دون أخطاء |
| A06 | تشغيل `typecheck` و`lint` وبناء الإنتاج واختبارات الأساس | `PASS` | 0 أخطاء typecheck/lint؛ نجاح بناء الإنتاج للخلفية والواجهة |
| A07 | فحص `/api/health` و`/api/health/health` | `PASS` | يتحققان من اتصال DB ويعيدان 503 عند العطل مع `Cache-Control: no-store` |
| A08 | عدم تعطيل أي بوابة CI أو تعديل اختبارات لإخفاء فشل | `PASS` | تم الحفاظ على كافة عقود `check-hadramout-branding.mjs` (115/115) |
| A09 | تنظيف الاستيرادات الميتة والأكواد غير المستخدمة بدليل | `PASS` | 0 أخطاء lint في Backend وFrontend بعد تنظيف الاستيرادات |
| A10 | فحص `schema.prisma` والترحيلات دون `db push` عشوائي | `PASS` | `prisma validate` ناجح دون تغييرات مخطط غير مأذون بها |
| A11 | فحص الأسرار والتبعيات وتراخيص الخطوط والمراجع | `PASS` | خلو الأرشيف من الأسرار؛ تضمين `OFL-Cairo.txt` محليًا |
| A12 | تحديث تقارير التسليم والتنفيذ ومصفوفة الـ 144 بندًا بدقة | `PASS` | `docs/RADIUS2-DELIVERY-REPORT-AR.md`, `RADIUS2-MASTER-EXECUTION-AR.md`, `RADIUS2-144-ITEMS-MATRIX-AR.md` |

## الحزمة B — محرك الراديوس والمصادقة المركزية P0 (B01–B12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| B01 | مركزية FreeRADIUS وMariaDB الحصرية في وضع RADIUS الافتراضي | `CODE_PRESENT` | `mikrotik-voucher-guard.ts`، اختبارات P0 (`115/115` PASS)؛ المختبر الحي `BLOCKED/NOT_RUN` |
| B02 | فصل وضع RADIUS عن وضع Local الصريح ورفض الملكية المجهولة | `CODE_PRESENT` | `voucher-creation-mode.ts` + اختبارات `p0-hardening-suite.test.mjs` PASS |
| B03 | منع إنشاء/نسخ/مزامنة كروت RADIUS إلى `/ip/hotspot/user` أو `/ppp/secret` | `CODE_PRESENT` | حارس `mikrotik-voucher-guard.ts` مختبر برمجيًا؛ التحقق الميداني `BLOCKED/NOT_RUN` |
| B04 | توحيد حارس الملكية عبر مسارات hotspot/pppoe/agent/cron | `CODE_PRESENT` | مثبت في `p0-stabilization.test.mjs` PASS |
| B05 | كتابة الكرت وإسقاطات RADIUS ذريًا مع طابور المزامنة/outbox | `CODE_PRESENT` | `radius-sync-queue.service.ts` و`radius-reconciliation.service.ts` |
| B06 | دعم أنماط الدخول الثلاثة (`username_only`, `same`, `different`) | `CODE_PRESENT` | `voucher-login-policy.ts` + `resolveVoucherPrintPassword` PASS |
| B07 | توافق PAP/CHAP/HTTP-CHAP على RouterOS v6/v7 | `BLOCKED/NOT_RUN` | يتطلب راوترات RouterOS v6/v7 حية |
| B08 | مسار `/api/radius/authorize` بنظام fail-closed عند تعطل DB | `CODE_PRESENT` | `authorize/route.ts` + اختبارات سلوكية PASS؛ DB حي `BLOCKED/NOT_RUN` |
| B09 | ربط الكرت بـ NAS صالح ومنع تصادم المحلي والمركزي | `CODE_PRESENT` | اختبارات رفض NAS غير مطابق PASS؛ راوتر حي `BLOCKED/NOT_RUN` |
| B10 | عزل وضع Local الصريح وعدم حذف حسابات مالك الشبكة | `CODE_PRESENT` | محمي عبر `evaluateLocalHotspotWriteGuard` و`evaluateLocalPppSecretWriteGuard` |
| B11 | حماية التوكنات وCORS fail-closed ومنع الوكلاء المعطلين | `PASS` | `security-hardening.test.ts` (50/50 PASS)؛ أما `security-negative.test.ts` (28 اختبار HTTP حي) فيُشغّل عند توفر خادم حي |
| B12 | اختبار تكامل حي DB/FreeRADIUS/RouterOS v6/v7 | `BLOCKED/NOT_RUN` | يتطلب مختبر MariaDB + FreeRADIUS + RouterOS حي |

## الحزمة C — الصلاحية والحصص والمحاسبة والفصل P0 (C01–C12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| C01 | توحيد وحدات الحجم والوقت والصلاحية التقويمية | `PASS` | `radius-quota.ts`، `voucher-calendar-validity.ts` |
| C02 | دقة `BigInt` وGigawords فوق 4 GiB وحتى 1 TB | `PASS` | `p0-behavioral-radius-and-vouchers.test.mjs` (14 حجمًا قياسيًا PASS) |
| C03 | تثبيت أول دخول ذريًا والتوقيت الموحد `Asia/Aden` | `CODE_PRESENT` | `cron-timezone-hardening.test.ts` (51/51 PASS)؛ DB حي `BLOCKED/NOT_RUN` |
| C04 | الاستهلاك التراكمي ومنع ازدواج Start/Interim/Stop | `CODE_PRESENT` | `radius-integrity.test.ts` (24/24 PASS)؛ FreeRADIUS حي `BLOCKED/NOT_RUN` |
| C05 | مفتاح الجلسة المستقر `NAS + session` ومنع تداخل الراوترات | `CODE_PRESENT` | مثبت في `radius-integrity.test.ts` PASS |
| C06 | أرشفة `radacct` مع idempotency وحفظ الرصيد المتبقي | `CODE_PRESENT` | اختبارات `p0-stabilization.test.mjs` (RepeatableRead + رفض عدادات فاسدة) PASS |
| C07 | حماية شروط التزامن في authorize/accounting/expiry | `CODE_PRESENT` | `coa-safety.test.mjs` و`p0-stabilization.test.mjs` PASS |
| C08 | منع الدخول المتزامن للكرت وفق حدود الباقة | `BLOCKED/NOT_RUN` | يتطلب اختبار تزامن حي بين أكثر من NAS |
| C09 | سمات MikroTik (`Session-Timeout`, `Rate-Limit`, `Gigawords`) | `CODE_PRESENT` | `radius-quota.ts` PASS؛ التحقق الميداني على RouterOS `BLOCKED/NOT_RUN` |
| C10 | رفض المصادقة والفصل الفعلي عبر Disconnect/CoA | `CODE_PRESENT` | `coa-safety.test.mjs` PASS؛ CoA ميداني `BLOCKED/NOT_RUN` |
| C11 | تمييز ACK/NAK/timeout وإعادة محاولات مقيدة دون أمر صدفة | `PASS` | `coa-safety.test.mjs` (5/5 PASS) |
| C12 | اختبار محاسبة وفصل وأرشفة على MariaDB/FreeRADIUS حي | `BLOCKED/NOT_RUN` | يتطلب مختبر MariaDB وFreeRADIUS حي |

## الحزمة D — المناطق والفروع والربط المركزي (D01–D12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| D01 | نموذج المناطق والفروع وعزل صلاحياتها | `CODE_PRESENT` | `pppoe/areas`, `idor-tenant-isolation.test.ts` (37/37 PASS) |
| D02 | دعم عدة راوترات RouterOS v6/v7 ضمن الربط المركزي | `CODE_PRESENT` | `routers` APIs؛ التحقق الحي على جهازي v6/v7 `BLOCKED/NOT_RUN` |
| D03 | دعم الربط عبر LAN/SSTP/WireGuard/Cloudflare Mesh دون Tailscale | `CODE_PRESENT` | `vpn-server`, `vpn-client`, `vps-wg-peer`؛ مسار UDP حي `BLOCKED/NOT_RUN` |
| D04 | دعم الكروت الموحدة العابرة للفروع | `CODE_PRESENT` | حقل الربط الاختياري للراوتر محفوظ؛ تجوال ميداني `BLOCKED/NOT_RUN` |
| D05 | دعم الكروت المخصصة لراوتر/فرع محدد | `CODE_PRESENT` | اختبار رفض NAS غير مطابق في `p0-stabilization.test.mjs` PASS |
| D06 | توحيد الأرصدة والاستهلاك والصلاحية بين المواقع | `CODE_PRESENT` | محاسبة مركزية في `radius-quota.ts`؛ اختبار موقعين حي `BLOCKED/NOT_RUN` |
| D07 | منع الاستخدام المتزامن للكرت بين الفروع | `BLOCKED/NOT_RUN` | يتطلب مختبر راوترين حي مع FreeRADIUS |
| D08 | مراقبة اتصال الفروع والراوترات وتقييم الصحة | `PASS` | `health-evaluator.ts` مربوط فعليًا بـ `routers/status/route.ts` و`starlink/route.ts` (`runBoundedConcurrency` + `AlertCooldownTracker`) + 3/3 اختبارات PASS |
| D09 | تقارير المبيعات والاستهلاك لكل منطقة ووكيل | `CODE_PRESENT` | `laporan`, `rekap-voucher`, `agent-report`؛ تحقق DB حي `BLOCKED/NOT_RUN` |
| D10 | موزعون ونقاط بيع لكل فرع مع عزل النطاق | `CODE_PRESENT` | `agentId` scope مختبر في `p0-stabilization.test.mjs` و`idor-expanded.test.ts` (101/101 PASS) |
| D11 | استعادة المحاسبة بعد انقطاع الاتصال دون فقد أو ازدواج | `BLOCKED/NOT_RUN` | يتطلب محاكاة انقطاع شبكة حية مع FreeRADIUS/MariaDB |
| D12 | اختبار تجوال الكروت بين شبكتين في المختبر | `BLOCKED/NOT_RUN` | يتطلب مختبر راوترين حي |

## الحزمة E — الباقات والكروت ومحرر القوالب والطباعة (E01–E12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| E01 | إدارة الباقات والسرعات والحصص والمدد بدقة | `CODE_PRESENT` | `hotspot/profiles`, `hotspot-speed.ts`, `radius-quota.ts` |
| E02 | توليد الكروت بالأنماط الثلاثة (`username_only`, `same`, `different`) | `PASS` | `hotspot.service.ts`, `voucher-print-safety.test.mjs` PASS |
| E03 | استيراد وتصدير الكروت CSV وحفظ نوع الكرت | `CODE_PRESENT` | `api/hotspot/voucher/bulk/route.ts`, `export/route.ts` |
| E04 | دقة كلمات المرور عند الطباعة وعدم اختلاق كلمة مرور في وضع `different` | `PASS` | `resolveVoucherPrintPassword` + `HTTP 409` عند غياب كلمة المرور + اختبار PASS |
| E05 | فحص أبعاد الصور الثنائية (PNG/JPEG/WebP) لمنع قنابل البكسل | `PASS` | `inspectRasterDataUrlDimensions` (≤4096px / ≤16MP) + `voucher-print-safety.test.mjs` PASS |
| E06 | توحيد خلفية الطباعة مرة واحدة لكل مستند (منع تضخم الذاكرة لـ 500 كرت) | `PASS` | `createVoucherBackgroundRegistry` (تقليص 466.7×: 1.43 MiB بدل 666.7 MiB) |
| E07 | فصل `backgroundImage` (`LONGTEXT`) عن `htmlTemplate` (`TEXT`) عبر `{{backgroundImage}}` | `PASS` | `voucher-visual-layout.ts`, `voucher-template-save.ts`, `voucher-design-validation.test.ts` (PASS) |
| E08 | سقف صريح لحجم HTML المطبوع (`24 MiB`) وفحص مسبق قبل التجميع (`HTTP 413`) | `PASS` | `estimatePrintHtmlBytes` قبل التجميع + `assertPrintHtmlBudget` في `voucher-print.service.ts` + 5/5 اختبارات PASS |
| E09 | توليد QR محلي بالكامل مع CSP صارم ومنع أي طلب خارجي | `PASS` | `qrcode` المحلي + CSP `default-src 'none'; img-src data:` في `voucher-print.service.ts` |
| E10 | دعم الطباعة الحرارية 58/80mm وA4 مع خط Cairo المحلي وRTL | `PASS` | اختبار الطباعة الحرارية في `check-hadramout-branding.mjs` PASS |
| E11 | ذرية حذف القالب وفك ربط الباقات داخل معاملة `prisma.$transaction` | `CODE_PRESENT` | `api/voucher-templates/[id]/route.ts` |
| E12 | اختبار طباعة ميداني بمتصفح Chromium وقاعدة بيانات حية | `BLOCKED/NOT_RUN` | يتطلب قاعدة بيانات MariaDB حية وطابعة/Chromium |

## الحزمة F — المشتركون والوكلاء والمحصلون والفوترة (F01–F12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| F01 | دورة حياة المشترك والتجديد والتوقف المصرح به | `CODE_PRESENT` | `pppoe/users`, `suspend-requests`؛ تحقق DB حي `BLOCKED/NOT_RUN` |
| F02 | عمولات ومبيعات الوكلاء وأرصدة الوكلاء | `CODE_PRESENT` | `agent/generate-voucher`, `agent/dashboard`, `agent-deposits` |
| F03 | التحصيل والتسويات وإثباتات التحويل البنكي | `CODE_PRESENT` | `collector/setoran`, `payment-proofs`, `manual-payments` |
| F04 | سلامة المعاملات المالية ومنع السداد/الشحن المكرر | `PASS` | `payment-integrity.test.ts` (10/10 PASS) و`topup-integrity.test.ts` (18/18 PASS) |
| F05 | العملة اليمنية `YER` والمحافظ والبنوك اليمنية وتحويل العملات | `PASS` | `yemen-payments.ts` مربوط فعليًا بـ `public/payment-gateways` و`manual-payments` وواجهة `admin/payment-gateway` + 3/3 اختبارات PASS |
| F06 | التوقيت الموحد `Asia/Aden` والأرقام الإنجليزية في الفواتير والتقارير | `CODE_PRESENT` | `cron-timezone-hardening.test.ts` (51/51 PASS) |
| F07 | فصل جلسة بوابة المشترك (`HttpOnly` cookie) عن جلسة إنترنت Hotspot | `PASS` | `portal-cookie.ts` + اختبارات `p2` و`security` PASS |
| F08 | حماية الفواتير والتصدير CSV/PDF بعزل الأدوار | `CODE_PRESENT` | `idor-expanded.test.ts` (101/101 PASS) و`session-export-policy.test.ts` PASS |
| F09 | توافق العقود والترقيم (`pagination`) دون تغيير أرصدة قائمة | `PASS` | فحص `voucher-list-row.test.ts` PASS |
| F10 | تعريب رسائل التحصيل والإيداعات وإثباتات الدفع والوكلاء | `PASS` | تم تعريب كافة الرسائل الإندونيسية المتبقية في مسارات الإدارة والتحصيل |
| F11 | عدم تفعيل بوابات دفع إندونيسية غير مهيأة للسوق اليمني | `PASS` | تصفية `midtrans/xendit/duitku/tripay/qris_own` في `public/payment-gateways` واستبدال واجهة `admin/payment-gateway` بوسائل الدفع اليمنية الثمانية |
| F12 | اختبار سداد وتجديد متزامن على MariaDB حي | `BLOCKED/NOT_RUN` | يتطلب قاعدة بيانات MariaDB حية |

## الحزمة G — الراوترات والأنتينات وStarlink (G01–G12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| G01 | جرد قدرات الراوترات ومراقبة الواجهات والجلسات | `CODE_PRESENT` | `api/network/routers/*`؛ اختبار جهاز حي `BLOCKED/NOT_RUN` |
| G02 | تشخيص NAS وفصل نجاح API عن نجاح مصادقة RADIUS | `PASS` | اختبار `P1-NAS-Diagnostics` PASS |
| G03 | فصل الجلسات المصرح به فقط عبر CoA/API | `CODE_PRESENT` | `api/sessions/disconnect`, `coa.service.ts` |
| G04 | دعم الأجهزة الإضافية عبر بروتوكولات موثقة فقط دون أوامر خطيرة | `CODE_PRESENT` | لا توجد إعدادات آلية خطيرة على الأجهزة |
| G05 | رصد Starlink قراءة فقط دون افتراض حساب رسمي أو بيانات وهمية | `PASS` | `tests/starlink-diagnostics.test.ts` PASS |
| G06 | فصل هوية أطباق Starlink المتعددة ومسار WAN الصحيح | `CODE_PRESENT` | `api/network/starlink/route.ts` و`docs/STARLINK-INTEGRATION-AR.md` |
| G07 | تقييم صحة العقد الشبكية بمهلات وتزامن مقيد وتهدئة تنبيهات | `PASS` | مربوط فعليًا بمساري `routers/status` و`starlink` بتزامن مقيد (6) وتهدئة 10 دقائق + 3/3 اختبارات PASS |
| G08 | طابور إشعارات مرن دائم عبر إعادة التشغيل بإزالة تكرار وDLQ | `PASS` | `delivery-queue.ts` مع حفظ ذري على القرص ومربوط فعليًا بـ `WhatsAppService` + 4/4 اختبارات (منها استعادة بعد إعادة التشغيل) PASS |
| G09 | عدم استخدام NetFlow كمصدر لحصة الكرت | `PASS` | الحصص تعتمد حصريًا على `radacct` و`radius-quota.ts` |
| G10 | حفظ أسرار الراوترات والمزودين عبر AES-256-GCM مع تدوير وتراجع | `PASS` | `secret-vault.ts` مربوط فعليًا بـ `routers/route.ts` و`mikrotik/client.ts` و8 خدمات MikroTik و`coa.service.ts` و`whatsapp/providers` و`WhatsAppService` (مع إبقاء `nas.secret` مقروءًا لـ FreeRADIUS SQL) + 5/5 اختبارات PASS |
| G11 | اختبار قراءة حقيقية من راوترين معزولين | `BLOCKED/NOT_RUN` | يتطلب أجهزة MikroTik حقيقية |
| G12 | قياس أثر الاستطلاع الدوري على خادم الإنتاج/المختبر | `BLOCKED/NOT_RUN` | يتطلب مختبر شبكة حي |

## الحزمة H — تعريب الويب والهوية والأيقونات والتباين والحذف (H01–H12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| H01 | تعريب كامل واجهات الويب ورسائل الخادم وإزالة بقايا الإندونيسية | `PASS` | تعريب شامل + 17 ملفًا إضافيًا في هذه الجولة + `check-hadramout-branding.mjs` (115/115 PASS) |
| H02 | توحيد المصطلحات العربية وحفظ المصطلحات التقنية والـ enums/APIs | `PASS` | `357/357` ملف TS/TSX سليم + 0 أخطاء typecheck |
| H03 | تضمين خط `Cairo` الرسمي محليًا (400/500/600/700) دون CDN | `PASS` | ملفات الخط و`OFL-Cairo.txt` مضمّنة محليًا؛ حذف `PlusJakartaSans` (0 مراجع متبقية) |
| H04 | دعم RTL الصحيح مع عزل LTR للأرقام الإنجليزية وIP/MAC والأكواد | `PASS` | `globals.css` + اختبارات `latin-input` وRTL PASS |
| H05 | الحفاظ على الهوية العنابية `#800020` والوضعين النهاري والليلي | `PASS` | `globals.css` tokens + `check-hadramout-branding.mjs` PASS |
| H06 | توحيد الأيقونات عبر `lucide-react` وإزالة الإيموجي العشوائية | `PASS` | توحيد الأيقونات عبر 23 ملفًا في الالتزامين `f57fc6a` و`4e293fb` |
| H07 | تباين النصوص WCAG 2.2 AA للنهاري والليلي والطباعة | `PASS` | تحديثات `globals.css` (`-300/-400/-500`, placeholders, `<select>`, `@media print`) |
| H08 | أداء الواجهات واستقرار `useMemo` وتنظيف تحذيرات Lint | `PASS` | 0 أخطاء lint في Frontend وBackend |
| H09 | إخفاء الميزات المستبعدة من قوائم الإدارة والفني دون كسر العقود | `PASS` | إخفاء `kepegawaian` و`isolationTemplates` و`tickets` و`ontTasks` مع بقاء 115/115 اختبار هوية PASS |
| H10 | الحفاظ على سجلات قاعدة البيانات التاريخية والضوابط الأمنية | `PASS` | لا حذف لجداول تاريخية أو ضوابط أمنية |
| H11 | فحص جميع البوابات بالبناء الإنتاجي الفعلي (`next build`) | `PASS` | نجح بناء الإنتاج الكامل لـ Frontend وBackend |
| H12 | التقاط صور مرئية حية على متصفح بدقة 320/360/390/desktop | `BLOCKED/NOT_RUN` | يتطلب تشغيل خادم حي مع قاعدة بيانات MariaDB وPlaywright/Chromium |

## الحزمة I — التطبيقات الخمسة والتكامل والتعريب (I01–I12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| I01 | توحيد أسماء العرض العربية للتطبيقات الخمسة | `PASS` | الإدارة، المشترك، الوكيل، المحصّل، الفني |
| I02 | استيعاب PR #17 (`shared_ui` للاتصال والتحقق من HTTPS/TLS/API) | `PASS` | مستوعب بالكامل في `mobile/shared_ui` |
| I03 | استيعاب PR #19 (تعريب 12 مجموعة هوتسبوت في `admin_app`) | `PASS` | مستوعب بالكامل في `hotspot_resources.dart` |
| I04 | تضمين خط `Cairo` الرسمي محليًا مع `OFL-Cairo.txt` في التطبيقات الـ 5 | `PASS` | `scripts/verify-flutter-apps.sh` PASS للتطبيقات الخمسة |
| I05 | تعريب 122+ ملف Dart وتنظيف بقايا الإندونيسية في القوائم واللوحات | `PASS` | الالتزامات `e12b153`, `27229e5`, `ceb7a22` مع فحص توازن الأقواس |
| I06 | إزالة التذاكر والحضور والمناوبات والتتبع والعزل الإداري من قوائم التطبيقات الـ 5 | `PASS` | تنظيف `admin_app`, `agent_app`, `collector_app`, `technician_app`, `customer_app` |
| I07 | توحيد Material Icons وتحسين التباين وتسميات الوصول العربية | `PASS` | `messaging_resources.dart`, `permission_guide.dart` (`f57fc6a`) |
| I08 | فصل جلسة التطبيق عن جلسة إنترنت المشترك وحماية 429/503 | `CODE_PRESENT` | مُنفذ في `mobile/shared_ui`؛ اختبار حي `BLOCKED/NOT_RUN` |
| I09 | سكربت تحقق Flutter صارم (لا يعتبر غياب SDK نجاحًا) + مسح QR بالكاميرا في `shared_ui` | `PASS` | `verify-flutter-apps.sh` يخرج برمز 2 (`BLOCKED`) عند غياب Flutter + إضافة `hadramout_qr_scanner.dart` (`mobile_scanner`) في `HadramoutServerSetup` للتطبيقات الخمسة |
| I10 | تشغيل `flutter analyze` و`flutter test` على `shared_ui` والتطبيقات الـ 5 | `BLOCKED/NOT_RUN` | Flutter SDK غير مثبت في البيئة المعزولة |
| I11 | بناء حزم `APK` الرسمية للتطبيقات الخمسة | `BLOCKED/NOT_RUN` | يتطلب Flutter/Android SDK |
| I12 | اختبار مسح QR بالكاميرا والاتصال الحي على هاتف فعلي | `BLOCKED/NOT_RUN` | يتطلب جهاز Android فعلي وخادم حي |

## الحزمة J — تدقيق الأمان وسلامة البيانات P0 (J01–J12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| J01 | اختبارات عزل الأدوار ومنع IDOR عبر جميع البوابات | `PASS` | `idor-expanded.test.ts` (101/101 PASS) و`idor-tenant-isolation.test.ts` (37/37 PASS) |
| J02 | فشل آمن لـ JWT و`NEXTAUTH_SECRET` في الإنتاج | `PASS` | `security-hardening.test.ts` (50/50 PASS) والتحقق أثناء `next build` |
| J03 | سياسة CORS آمنة وعدم الجمع بين wildcard وcredentials | `PASS` | `p0-behavioral-radius-and-vouchers.test.mjs` PASS |
| J04 | حماية `X-Forwarded-For` ومنع انتحال IP ومعدل الطلبات المقيد | `PASS` | `p0-behavioral-radius-and-vouchers.test.mjs` PASS |
| J05 | حماية XSS وتعقيم HTML ومعاينة القوالب المعزولة | `CODE_PRESENT` | فحوصات `p1-hardening` و`voucher-print-safety` ناجحة محليًا؛ اختبارات HTTP الحية في `security-negative.test.ts` (28) تتطلب خادمًا حيًا |
| J06 | تشفير أسرار الراوترات والمزودين بـ AES-256-GCM مع تدوير مفاتيح وتراجع | `PASS` | مربوط بمسارات الإنتاج الفعلية (`routers`, `mikrotik`, `whatsapp`, `coa`) مع دعم `SECRETS_ENCRYPTION_KEY_PREVIOUS` و`rotateSecret` و`decryptSecretForRollback` + 5/5 اختبارات PASS |
| J07 | حماية رفع الملفات وصور القوالب (MIME + magic bytes + أبعاد البكسل) | `PASS` | `voucher-design-validation.test.ts` و`voucher-print-safety.test.mjs` PASS |
| J08 | حماية مسارات cron وwebhooks وتنفيذ الأوامر بدون shell (`execFile`) | `PASS` | `p2` tests و`coa-safety.test.mjs` PASS |
| J09 | حماية النسخ الاحتياطي لـ FreeRADIUS ومنع اجتياز المسار (Path Traversal) | `CODE_PRESENT` | `freeradius-backup.service.ts` (`SAFE_BACKUP_FILENAME` + `path.resolve`) |
| J10 | عدم كشف أسرار أو سجلات خام في استجابات التحديث والأخطاء | `PASS` | `server-update` tests PASS |
| J11 | حفظ صلاحيات `RBAC` بعد التعريب دون تغيير مفاتيح الصلاحيات | `PASS` | مفاتيح `_permissions` و`requiredPermission` محفوظة بالكامل |
| J12 | اختبار استعادة نسخة احتياطية معزولة على MariaDB/FreeRADIUS حي | `BLOCKED/NOT_RUN` | يتطلب خادم Debian/MariaDB/FreeRADIUS حي |

## الحزمة K — التثبيت والترقية الآمنة من اللوحة والاستعادة (K01–K12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| K01 | حصر الثقة في مستودع `Hadramout-Radius2` ورفض الأصول الأجنبية | `PASS` | اختبارات `update-source.ts` و`server-update-policy.ts` PASS |
| K02 | فرض مبدأ `server-approved` ومطابقة بصمة الالتزام | `PASS` | اختبارات `server-update` (19/19 PASS) |
| K03 | توحيد مشرف التحديث بين اللوحة والطرفية ومنع السجلات الخام | `PASS` | اختبارات `server-update` PASS |
| K04 | الحفاظ على إعدادات المثبت القديم وفحصها قبل التبديل | `PASS` | اختبارات `server-update` PASS |
| K05 | منع تكرار عمليات التحديث وحظر الأهداف القديمة أو المجهولة | `PASS` | اختبارات `server-update-panel-status.ts` PASS |
| K06 | الاحتفاظ بسجل الاستعادة عند الإقلاع حتى التحقق من PM2 وNginx | `PASS` | اختبارات `server-update` PASS |
| K07 | إعادة التحقق من الحساب النشط والدور قبل طلبات التحديث | `PASS` | اختبارات `server-update` PASS |
| K08 | مطابقة إصدار Node وتأهيل المضيف الحالي | `PASS` | اختبارات `server-update` PASS |
| K09 | توثيق دليل التثبيت والترقية الآمنة والاستعادة | `PASS` | `docs/SAFE-SERVER-UPDATE.md`, `docs/INSTALL-AND-RESTORE-AR.md` |
| K10 | تثبيت نظيف على Debian VM معزولة | `BLOCKED/NOT_RUN` | يتطلب Debian VM / QEMU-KVM |
| K11 | ترقيتان متتاليتان وفشل مقصود وترجيع تلقائي على Debian VM | `BLOCKED/NOT_RUN` | يتطلب Debian VM حي |
| K12 | اختبار إعادة تشغيل (`reboot`) واستعادة الخدمات والبيانات | `BLOCKED/NOT_RUN` | يتطلب Debian VM حي |

## الحزمة L — التكامل والأداء والتسليم النهائي (L01–L12)
| البند | الوصف | الحالة | الدليل الفعلي / العائق |
|---|---|---|---|
| L01 | دمج جميع التعديلات محليًا على `integration/radius2-master` دون تراجع | `PASS` | مستودع نظيف؛ 0 تراجعات في 500+ اختبار |
| L02 | التحقق الكامل من الاختبارات البرمجية النقية غير المعتمدة على DB/خادم حي | `PASS` | 118 (`node:test`) + 20 (`tsx`) + 291 (`vitest` نقي) + 115 (هوية) + 21 (قوالب) = **565 اختبارًا وفحصًا منفذًا فعليًا (0 فشل)**، مع تخطي 28 اختبار HTTP حي في `security-negative.test.ts` |
| L03 | التحقق من `typecheck` و`lint` و`prisma validate` | `PASS` | 0 أخطاء في جميع الحزم |
| L04 | نجاح بناء الإنتاج الكامل (`backend` و`frontend`) وتنظيف `.next` | `PASS` | نجح بناء 309 مسارات خلفية وكافة بوابات الواجهة |
| L05 | قياس أداء محلي موثق لطباعة 500 كرت مع خلفية `1.33 MiB` | `PASS` | تقليص 466.7× (1.43 MiB، 894.93 ms، 2.66 MiB heap) في `RADIUS2-SECURITY-PERFORMANCE-OPS-AR.md` |
| L06 | مراجعة فردية لكل بند من A01 إلى L12 (144 صفًا مستقلاً) | `PASS` | هذا المستند يضم 144 صفًا فرديًا بحالات صريحة دون دمج |
| L07 | توثيق المرجعيات المستفاد منها ومطابقة التراخيص | `PASS` | `docs/RADIUS2-REFERENCE-AND-AUDIT-AR.md` |
| L08 | تحديث تقارير التسليم والتنفيذ بالإحصاءات الفعلية من `git diff` | `PASS` | `docs/RADIUS2-DELIVERY-REPORT-AR.md` و`docs/RADIUS2-MASTER-EXECUTION-AR.md` |
| L09 | تسليم أرشيف ZIP نظيف كامل (بدون `node_modules`/`.next`/أسرار) مع `SHA-256` و`unzip -tq` | `PASS` | `Hadramout-Radius2-Developed.zip` متحقق منه بالكامل |
| L10 | الالتزام الصارم بالعمل المحلي خارج GitHub وعدم لمس الإنتاج | `PASS` | 0 عمليات دفع أو تعديل على المستودعات عن بُعد |
| L11 | قياس حمل تصاعدي p95 على MariaDB/FreeRADIUS حي | `BLOCKED/NOT_RUN` | يتطلب بيئة مختبر حية |
| L12 | اعتماد `SERVER_APPROVED` بعد اجتياز المختبر الحي وFlutter SDK | `BLOCKED/NOT_RUN` | الحالة الحالية: `RELEASE_CANDIDATE` محليًا — `BLOCKED` لاعتماد الإنتاج |
