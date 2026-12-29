import {access} from 'node:fs/promises';

const files=['public/index.html','public/style.css','public/app.js','public/history.js','public/regression.js','public/regression-ui.js','api/simulate.js','server.js','lib/engine.js','vercel.json','README.md'];
for(const file of files) await access(file);
console.log(`Source, documentation and deployment entrypoints verified (${files.length} files).`);
