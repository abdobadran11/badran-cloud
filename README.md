# BADRAN CLOUD

منصة استقبال وأرشفة الملفات — Developed by Abdo Badran · BADRAN TECH.

## MVP 0.1.0
- واجهة عربية متجاوبة قابلة للتثبيت PWA، ونظام معاينة غير متصل؛ لا يزعم أن الملفات حُفظت.
- مدير عام ومؤسسات وأعضاء برموز وصول عشوائية منفصلة، تعطيل الحسابات، وجلسات محدودة المدة.
- إنشاء المجلدات / المجلدات الفرعية، اختيار ملفات ومجلدات متعددة، تسمية الملفات قبل الرفع، سجل ورفع مجزأ قابل للاستكمال (حتى 2 GiB لكل ملف).
- حفظ البايتات الأصلية على Google Drive. تستخدم صلاحية OAuth `drive.file` فقط، مع تحقق من عنوان حساب الأرشيف المتوقع. لا تُرسل رموز Google أو عناوين جلسات الرفع إلى أعضاء الفريق.
- لا ينفذ العضو حذفًا أو تعديلًا أو نقلًا للملفات. المدير يستطيع فتح الأرشيف ونقل الملفات إلى المهملات؛ إدارة الأسماء والنقل تتم في Google Drive.
- لا توجد أسرار أو ملفات تشغيلية في المستودع.

## نشر الواجهة
GitHub Settings → Pages → Deploy from a branch → main → /docs → Save.
المسار المنشور المتوقع: https://abdobadran11.github.io/badran-cloud/
لا تستخدم المعاينة كرفع إنتاجي.

## نشر الخادم
من مجلد worker باستخدام Cloudflare Wrangler وقاعدة مجانية:
```sh
npx wrangler login
npx wrangler d1 create badran-cloud
# ضع database_id الحقيقي في wrangler.toml
npx wrangler d1 execute badran-cloud --remote --file=schema.sql
npx wrangler secret put ADMIN_CODE
npx wrangler secret put DATA_KEY
npx wrangler secret put STORAGE_EMAIL
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler deploy
```
يفضل توليد ADMIN_CODE محليًا: `openssl rand -hex 32`، وDATA_KEY: `openssl rand -base64 32`. احتفظ بهما في مدير كلمات المرور ولا ترسلهما أو تضعهما في GitHub. STORAGE_EMAIL هو حساب الأرشيف المعتمد. لا تغيّر DATA_KEY بعد الربط.

Google Cloud: أنشئ مشروعًا مستقلًا، فعّل Google Drive API، جهز OAuth consent screen بتطبيق External، وأضف حساب الأرشيف إلى Test users لو التطبيق في Testing، وأنشئ OAuth Client من نوع Web application. ضمن Authorized redirect URIs أضف بالضبط `https://<worker-domain>/oauth/callback`، ثم ضع Client ID وClient Secret في أسرار Worker. عند استخدام Testing قد تنتهي صلاحية refresh token خلال سبعة أيام؛ للنشر المستمر راجع حالة OAuth والنشر وشروط Google قبل الاعتماد. التطبيق لا يطلب صلاحية Drive الكاملة.

عدّل docs/config.js إلى رابط Worker الفعلي HTTPS (بلا مسار)، وأعد نشر Pages.
افتح التطبيق، سجل الدخول باستخدام ADMIN_CODE من مدير كلمات المرور، اختر لوحة الإدارة ثم ربط حساب Google. فوّض حساب الأرشيف المحدد فقط. أضف المؤسسة ثم الأعضاء؛ أرسل لكل عضو رمزه بشكل خاص.

## اختبار وتشغيل
```sh
node --test test/*.test.mjs
python3 -m http.server 8080 --directory docs
```
تم تصميم النقل على أجزاء 4 MiB، ولا يضمن الاستمرار عندما يغلق النظام PWA، خصوصًا iOS. استكمال جلسة بعد إعادة فتح التطبيق يتطلب إعادة اختيار الملف نفسه والمسار والاسم؛ معرفات الجلسة محفوظة محليًا ولا تحفظ بيانات الملفات نفسها. الجلسات قد تنتهي بعد أسبوع؛ عند ذلك يبدأ رفع جديد. الملفات المتطابقة بالاسم لا تستبدل ملفات سابقة؛ منع التكرار الكامل عبر عدة أجهزة غير منفذ. الحصص والتخزين يعتمد على مزود الخدمة. لا توجد معالجة خلفية أو سحب لصور الهاتف دون اختيار المستخدم. لا تشغيل إنتاجي قبل تفويض Drive، إعداد Cloudflare ونجاح تجربة رفع فعلية.

## موصل Google Apps Script (0.1.1)
مسار بديل رسمي للتفويض: مشروع Apps Script مستقل بحساب الأرشيف، باستخدام الملفات في `apps-script/`. يقتصر نطاق Drive على `drive.file` مع طلبات HTTPS الخارجية لبدء الرفع، ولا تُصدر رموز OAuth إلى Cloudflare أو الأجهزة. انشر كتطبيق ويب يعمل بواسطة المالك؛ يحتاج عنوانًا قابلًا للوصول من Worker دون حساب Google، لكن كل الطلبات التي لا تحمل مفتاح 256-bit الصحيح تُرفض قبل أي استدعاء Drive. لا تشارك المفتاح أو عنوان الجلسة. ضع `BRIDGE_KEY` في Script Properties ونسخته في سر `DRIVE_BRIDGE_KEY` في Worker، ورابط النشر في `DRIVE_BRIDGE_URL`، واحتفظ بملكية المشروع لحساب الأرشيف. فعّل الربط من زر الإدارة بعد النشر، وتأكد من مطابقة البريد. الحصص اليومية لخدمة Apps Script تظل سارية؛ العنوان العام لا يمنح وصولًا للملفات، لكن يمكن أن يتلقى طلبات غير مصرح بها.

## الإصدار 2.0.0 — تحديث دون توقف مقصود
- طبّق `worker/migrations/002-v2.sql` أولًا؛ جميع العمليات CREATE IF NOT EXISTS، لا تغيّر أو تحذف بيانات V1. استخدم نسخة Worker الحالية كخطة رجوع ثم انشر Worker V2، ثم واجهة Pages ذات الأصول الجديدة `app.v2.js` و`style.v2.css`. تظل ملفات وأكواد الأعضاء والجلسات القديمة صالحة. لا تغيّر مفاتيح Worker أو عنوان موصل Drive.
- جلسة العضو مستمرة حتى الإيقاف أو تسجيل الخروج أو مسح تخزين المتصفح؛ صلاحية المدير تظل سبعة أيام كحد أقصى وتُحفظ في sessionStorage. الأجهزة هنا جلسات مستقلة بلقب عام (النظام والمتصفح) ووقت آخر نشاط، وليست بصمة عتادية. لا نجمع الموقع أو IP. تخزين الرمز المستمر مرتبط بأصل GitHub Pages؛ يجب عدم تشغيل سكربتات غير موثوقة في أي مشروع ضمن الأصل نفسه. الأفضل مستقبلًا نطاق مستقل للتطبيق.
- تحديد مجلدات مسموحة وحصص إجمالية اختيارية للأعضاء. حجز المساحة في D1 قبل إنشاء جلسة Drive، مع منع السباق. الجلسات النشطة تحسب ضمن الحصة. المجلدات والأذونات تراجع على الخادم أيضًا للعملاء القدامى. طلب بدأ قبل إيقاف العضو قد ينتهي؛ الطلبات التالية تُرفض.
- بصمة المحتوى من جميع أجزاء الملف (SHA-256 لكل جزء ثم SHA-256 لمجموع البصمات والحجم) تمنع تكرار المحتوى المكتمل داخل المجلد والمؤسسة في V2. لا تتطابق بأسماء أو أحجام الملفات وحدها. لا نفحص محتوى ملفات V1 القديمة بأثر رجعي ولا نستبدل أي ملف. العميل القديم متوافق ولا يرسل بصمة. طلبات بدء الرفع المعادة تُعرف بمعرف مستقل؛ استكمال ملفات V1 المخزنة محليًا مدعوم.
- إعادة المحاولة التلقائية مع فحص موضع الاستكمال بعد خطأ الشبكة أو استجابة غير مؤكدة. يجب بقاء التطبيق مفتوحًا؛ إذا أغلق الهاتف التطبيق أو أزال الملف المحلي، اختر الملف نفسه مجددًا. لا وصول تلقائي إلى صور الهاتف.
- أرشيف قابل للبحث والفلاتر والصفحات، إحصائيات وقراءة مساحة Drive من الحساب نفسه، وإشعارات تحميل غير مقروءة وتصدير XLSX (حتى 10,000 صف بالعملية؛ استخدم فلاتر عند الحاجة). تنبيهات النظام اختيارية أثناء فتح الصفحة، لا push عند إغلاقها. سجل الإدارة يبدأ من V2.
- أضف أمر `storage` من `apps-script/Code.gs` إلى **النشر الحالي نفسه** (إصدار جديد لنفس deployment بدون تغيير النطاقات أو المفتاح). يمكن تفعيل هذا الأمر قبل Worker؛ لا يؤثر في واجهة V1.
- اختبارات: `node --test test/*.test.mjs`؛ لاختبار المتصفح ثبّت Playwright وChromium ثم `node --test test/ui.test.cjs`. فرع `develop/v2` يملك Workflow اختبارات مستقل؛ لا ينشر تلقائيًا على main.

### V3 — PWA queue and Web Push
- Version 3 keeps the existing origin, member codes and V2 API compatibility. Migration 003 adds only a subscription table; apply before deploying Worker. No Apps Script changes.
- Selected files are staged in IndexedDB when the user starts a queue. The browser may refuse or evict storage; if so reselect the original file for legacy resumable recovery. Saved bytes are scoped to the current session digest, cleared on logout/revocation when detected. Use trusted devices. Background Sync is best-effort on supporting browsers (bounded chunk per event, only members, Web Locks); iOS foreground reopening resumes where the server confirms. Explicit pause stops after current chunk. No unselected data access.
- Web Push uses encrypted endpoints and VAPID keys (generated once, encrypted with existing DATA_KEY), encrypted generic payloads and opt-in subscription, no paid provider. Only active owner/admin sessions are targeted, max 8 recent devices per completion; delivery is unguaranteed. iOS requires home-screen installation and permission, iOS 16.4+. Browser push services may impose limits. Local notifications for final client failures where allowed; no push if connectivity prevents the server knowing the event. 
- Deploy: run CI, D1 migration 003, preview Worker health, deploy, verify V2 compatibility, then fast-forward main. Rollback Worker version and Pages commit independently; additive tables can remain.
