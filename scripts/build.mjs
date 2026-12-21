import { build } from 'vite';

await build({ build: { outDir: 'dist/client', emptyOutDir: true } });
console.log('Local frontend built. Run npm start to serve it.');
