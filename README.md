# Agentlar Ofisi

Gemini API asosidagi, 9 rolga ajratilgan AI ish jamoasi.

## Ishga tushirish

- Node.js 20 yoki undan yangiroq.
- `npm install`
- `.env.example` faylidan `.env` yarating.
- `GEMINI_API_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `SUPABASE_URL` va `SUPABASE_SERVICE_ROLE_KEY` qiymatlarini kiriting.\n- `supabase/schema.sql` faylidagi SQL kodni Supabase SQL Editor’da bir marta ishga tushiring.
- `npm start`

## Render sozlamalari

Render Web Service uchun:
- Build: `npm install`
- Start: `npm start`
- Environment: `GEMINI_API_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`

`ADMIN_PASSWORD` uchun kamida 16 belgili maxfiy parol tanlang. `SESSION_SECRET` alohida, uzun tasodifiy qiymat bo‘lsin. Ularni GitHub kodiga yoki chatga yozmang.

## Muhim cheklovlar

- Render Free xizmati bo‘sh turganda uxlab qolishi mumkin; bu doimiy 24/7 ishlash kafolati emas.
- Supabase o‘rnatilsa, vazifa holati va natijalari `agent_jobs` jadvalida saqlanadi. Server qayta ishga tushgan paytdagi bajarilayotgan vazifa avtomatik davom ettirilmaydi, lekin uzilgan deb belgilanadi. Supabase ulanmagan bo‘lsa, vazifa holati faqat server xotirasida qoladi.
- 9 rol bitta Gemini API orqali ketma-ket ishlaydi; ular alohida mustaqil hisoblar emas.
- Tadqiqot agenti Google Search, Dasturchi agenti Gemini code execution vositasidan foydalanadi.
- GitHub, Telegram yoki boshqa tashqi akkauntlarda avtomatik amallar bajarish hozircha ulanmagan.

## Tekshiruv

`npm test`
