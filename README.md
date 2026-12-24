# Agentlar Ofisi

Gemini API asosidagi, 9 rolga ajratilgan AI ish jamoasi.

## Ishga tushirish

- Node.js 20 yoki undan yangiroq.
- `npm install`
- `.env.example` faylidan `.env` yarating.
- `GEMINI_API_KEY`, `ADMIN_PASSWORD` va `SESSION_SECRET` qiymatlarini kiriting.
- `npm start`

## Render sozlamalari

Render Web Service uchun:
- Build: `npm install`
- Start: `npm start`
- Environment: `GEMINI_API_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`

`ADMIN_PASSWORD` uchun kamida 16 belgili maxfiy parol tanlang. `SESSION_SECRET` alohida, uzun tasodifiy qiymat bo‘lsin. Ularni GitHub kodiga yoki chatga yozmang.

## Muhim cheklovlar

- Render Free xizmati bo‘sh turganda uxlab qolishi mumkin; bu doimiy 24/7 ishlash kafolati emas.
- Ish jarayoni hozircha server xotirasida saqlanadi. Server qayta ishga tushsa, davom etayotgan vazifa holati yo‘qoladi.
- 9 rol bitta Gemini API orqali ketma-ket ishlaydi; ular alohida mustaqil hisoblar emas.
- Tadqiqot agenti Google Search, Dasturchi agenti Gemini code execution vositasidan foydalanadi.
- GitHub, Telegram yoki boshqa tashqi akkauntlarda avtomatik amallar bajarish hozircha ulanmagan.

## Tekshiruv

`npm test`
