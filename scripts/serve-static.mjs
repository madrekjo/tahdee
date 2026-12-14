import express from 'express';

// سيرفر بسيط لمعاينة نسخة GitHub Pages محلياً (بدون SPA fallback)
const app = express();
const port = Number(process.env.PORT) || 4100;
app.use(express.static('.', { extensions: ['html'] }));
app.listen(port, () => console.log(`static preview on http://localhost:${port}`));
