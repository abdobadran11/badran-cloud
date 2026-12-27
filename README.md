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
