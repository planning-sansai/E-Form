import {copyFile} from 'node:fs/promises';
await copyFile(new URL('../api/api.php', import.meta.url), new URL('../dist/browser/api.php', import.meta.url));
