#!/usr/bin/env node
// Запуск сервера «Лапы». Переменные окружения:
//   PORT           порт (по умолчанию 3000)
//   HOST           адрес (по умолчанию 0.0.0.0, доступно в локальной сети)
//   LAPA_DATA_DIR  каталог с базой (по умолчанию ./data)
import { networkInterfaces } from 'node:os';
import { openDb } from './db.js';
import { startServer } from './app.js';

const db = openDb();
const server = await startServer(db);
const port = server.address().port;
const lan = Object.values(networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${port}`);

console.log(`Лапа запущена. База: ${db.path}`);
console.log(`  На этом компьютере: http://localhost:${port}`);
for (const u of lan) console.log(`  В сети клиники:     ${u}`);

const stop = () => { server.close(); db.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
