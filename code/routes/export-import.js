const express = require('express');
const router = express.Router();
const archiver = require('archiver');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const config = require('../services/paths');
const sqliteService = require('../services/sqlite.service');
const transfer = require('../services/transfer.service');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 100 * 1024 * 1024 }
});

router.get('/export', async (req, res) => {
    try {
        const format = req.query.format === 'xml' ? 'xml' : 'json';
        const includeFiles = req.query.includeFiles === 'true';
        const ids = req.query.ids ? req.query.ids.split(',').map(Number).filter(n => !isNaN(n)) : null;

        const data = await transfer.buildExport({ ids, includeFiles });
        const document = { ...data, files: transfer.publicFiles(data.files) };

        const archive = archiver('zip', { zlib: { level: 9 } });
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="mock-server-export-${Date.now()}.zip"`);
        archive.pipe(res);

        if (format === 'xml') archive.append(transfer.toXml(data), { name: 'data.xml' });
        else archive.append(JSON.stringify(document, null, 2), { name: 'data.json' });
        archive.append(JSON.stringify(transfer.manifestFor(data, format, includeFiles), null, 2), { name: 'manifest.json' });
        for (const file of data.files) archive.file(file.fullPath, { name: `uploads/${file.storedName}` });

        await archive.finalize();
    } catch (error) {
        console.error('[EXPORT] Error:', error);
        if (!res.headersSent) res.status(500).json({ error: error.message });
    }
});

router.post('/import', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file provided' });
        }
        const results = await transfer.importZip(req.file.buffer, {
            conflictStrategy: req.body.conflictStrategy || 'skip',
            importFiles: req.body.importFiles === 'true'
        });
        res.json({ success: true, results });
    } catch (error) {
        console.error('[IMPORT] Error:', error);
        res.status(/not found|not a Mock Server|Unexpected|JSON/.test(error.message) ? 400 : 500).json({ error: error.message });
    }
});

/**
 * GET /api/export/preview
 * Get export statistics without creating the file
 */
router.get('/export/preview', async (req, res) => {
    try {
        const db = sqliteService.getDatabase();

        const routesCount = await new Promise((resolve, reject) => {
            db.get('SELECT COUNT(*) as count FROM rutas', [], (err, row) => {
                if (err) reject(err);
                else resolve(row?.count || 0);
            });
        });

        const tagsCount = await new Promise((resolve, reject) => {
            db.get('SELECT COUNT(*) as count FROM tags', [], (err, row) => {
                if (err) reject(err);
                else resolve(row?.count || 0);
            });
        });

        const conditionsCount = await new Promise((resolve, reject) => {
            db.get('SELECT COUNT(*) as count FROM conditional_responses', [], (err, row) => {
                if (err) reject(err);
                else resolve(row?.count || 0);
            });
        });

        const fallbacksCount = await new Promise((resolve, reject) => {
            db.get('SELECT COUNT(*) as count FROM proxy_fallbacks', [], (err, row) => {
                if (err) reject(err);
                else resolve(row?.count || 0);
            });
        });

        const routesWithFiles = await new Promise((resolve, reject) => {
            db.get('SELECT COUNT(*) as count FROM rutas WHERE filePath IS NOT NULL AND filePath != ""', [], (err, row) => {
                if (err) reject(err);
                else resolve(row?.count || 0);
            });
        });

        // Calculate files size
        let filesSize = 0;
        const uploadsDir = path.join(config.DATA_DIR, 'uploads');
        if (fs.existsSync(uploadsDir)) {
            const files = fs.readdirSync(uploadsDir);
            files.forEach(file => {
                const stats = fs.statSync(path.join(uploadsDir, file));
                filesSize += stats.size;
            });
        }

        res.json({
            success: true,
            stats: {
                routes: routesCount,
                tags: tagsCount,
                conditions: conditionsCount,
                fallbacks: fallbacksCount,
                files: routesWithFiles
            },
            filesSize: filesSize,
            filesSizeFormatted: formatBytes(filesSize)
        });

    } catch (error) {
        console.error('[EXPORT PREVIEW] Error:', error);
        res.status(500).json({ error: error.message });
    }
});

function formatBytes(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * POST /api/import/git
 * Clone a git repository and import its contents
 */
router.post('/import/git', async (req, res) => {
    try {
        const { repoUrl, branch, commit, sshKey, conflictStrategy } = req.body;

        if (!repoUrl) {
            return res.status(400).json({ error: 'Repository URL is required' });
        }

        // Import auto-import service
        const autoImportService = require('../services/auto-import.service');

        console.log(`[GIT IMPORT] Starting git import from: ${repoUrl}`);

        const results = await autoImportService.cloneAndImportGitRepo({
            repoUrl,
            branch: branch || null,
            commit: commit || null,
            sshKey: sshKey || null,
            conflictStrategy: conflictStrategy || 'skip'
        });

        res.json({
            success: true,
            results
        });

    } catch (error) {
        console.error('[GIT IMPORT] Error:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/import/directory
 * List files available for import in the import directory
 */
router.get('/import/directory', async (req, res) => {
    try {
        const autoImportService = require('../services/auto-import.service');
        const importDir = autoImportService.IMPORT_DIR;

        if (!fs.existsSync(importDir)) {
            return res.json({ success: true, files: [] });
        }

        const files = [];
        const scanDirectory = (dir, relativePath = '') => {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
                const fullPath = path.join(dir, entry.name);
                const relPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;

                if (entry.isDirectory() && entry.name !== '.git') {
                    scanDirectory(fullPath, relPath);
                } else if (entry.isFile()) {
                    const ext = path.extname(entry.name).toLowerCase();
                    const baseName = path.basename(entry.name, ext).toLowerCase();

                    // Include ZIP files, and JSON/XML files with valid names
                    const isValidFile = ext === '.zip' ||
                        (ext === '.json' && (baseName === 'data' || baseName.includes('export') || baseName.includes('mock'))) ||
                        (ext === '.xml' && (baseName === 'data' || baseName.includes('export') || baseName.includes('mock')));

                    if (isValidFile) {
                        const stats = fs.statSync(fullPath);
                        files.push({
                            name: entry.name,
                            path: relPath,
                            type: ext.substring(1).toUpperCase(),
                            size: stats.size,
                            sizeFormatted: formatBytes(stats.size),
                            modified: stats.mtime
                        });
                    }
                }
            }
        };

        scanDirectory(importDir);

        res.json({
            success: true,
            files,
            directory: importDir
        });

    } catch (error) {
        console.error('[IMPORT DIRECTORY] Error:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * POST /api/import/directory
 * Import all files from the import directory
 */
router.post('/import/directory', async (req, res) => {
    try {
        const { conflictStrategy } = req.body;
        const autoImportService = require('../services/auto-import.service');

        console.log('[IMPORT DIRECTORY] Starting import from directory');

        const results = await autoImportService.importFromDirectory(
            autoImportService.IMPORT_DIR,
            conflictStrategy || 'skip'
        );

        res.json({
            success: true,
            results
        });

    } catch (error) {
        console.error('[IMPORT DIRECTORY] Error:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
