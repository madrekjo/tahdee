import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupRealtime } from './lib/realtime.js';
import { registerApi } from './lib/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);

setupRealtime(server);
registerApi(app);

app.use('/uploads', express.static(path.join(__dirname, 'uploads'), { index: false, dotfiles: 'deny' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, () => {
  console.log(`⏳ تحدي الدراسة شغّال على http://localhost:${PORT}`);
});
