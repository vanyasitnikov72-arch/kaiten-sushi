import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

function saveLevelDevPlugin(): Plugin {
  return {
    name: 'save-level-dev',
    configureServer(server) {
      server.middlewares.use('/api/save-level', (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }

        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            const payload = JSON.parse(raw) as Record<string, unknown>;
            const id = Math.max(1, Math.round(Number(payload.id) || 1));
            const padded = String(id).padStart(2, '0');
            const fileName = `level_${padded}.json`;
            const levelsDir = path.resolve(process.cwd(), 'src/levels');
            const filePath = path.join(levelsDir, fileName);

            const levelData = { ...payload, id };
            if (!levelData.shooterPos && levelData.chefPos) {
              levelData.shooterPos = levelData.chefPos;
            }
            fs.writeFileSync(filePath, `${JSON.stringify(levelData, null, 2)}\n`, 'utf8');

            // If this is a new level ID not yet registered in src/levels/index.ts, add it
            const indexPath = path.join(levelsDir, 'index.ts');
            if (fs.existsSync(indexPath)) {
              const indexSrc = fs.readFileSync(indexPath, 'utf8');
              if (!indexSrc.includes(fileName)) {
                const varName = `level${padded}`;
                const importLine = `import ${varName} from './${fileName}';`;
                let updated = indexSrc.replace(
                  /(import\s+level\d+\s+from\s+'\.\/level_\d+\.json';\r?\n)(?!import\s+level)/,
                  `$1${importLine}\n`
                );
                updated = updated.replace(
                  /(\];)/,
                  `  ${varName} as LevelConfig,\n$1`
                );
                fs.writeFileSync(indexPath, updated, 'utf8');
              }
            }

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true, file: fileName }));
          } catch (err) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [saveLevelDevPlugin()],
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsInlineLimit: 4096,
  },
});
