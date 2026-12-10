/**
 * Auto-Import Service
 * Handles automatic importing of routes from files and git repositories on startup
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const config = require('./paths');
const transfer = require('./transfer.service');

// Import directory path
const IMPORT_DIR = path.join(config.DATA_DIR, 'import');
const UPLOADS_DIR = path.join(config.DATA_DIR, 'uploads');

// Environment variables
const ENV_GIT_REPO = process.env.MOCK_SERVER_GIT_REPO;
const ENV_GIT_BRANCH = process.env.MOCK_SERVER_GIT_BRANCH;
const ENV_GIT_COMMIT = process.env.MOCK_SERVER_GIT_COMMIT;
const ENV_GIT_SSH_KEY = process.env.MOCK_SERVER_GIT_SSH_KEY;
const ENV_CONFLICT_STRATEGY = process.env.MOCK_SERVER_IMPORT_CONFLICT || 'skip';

let sqliteService = null;

/**
 * Initialize the auto-import service
 */
async function init(sqlite) {
    sqliteService = sqlite;

    // Ensure import directory exists
    if (!fs.existsSync(IMPORT_DIR)) {
        fs.mkdirSync(IMPORT_DIR, { recursive: true });
        console.log('[AUTO-IMPORT] Created import directory:', IMPORT_DIR);
    }

    // Ensure uploads directory exists
    if (!fs.existsSync(UPLOADS_DIR)) {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }
}

/**
 * Run auto-import on startup
 * 1. Check for git repo in environment variables
 * 2. Check for files in import directory
 */
async function runStartupImport() {
    console.log('[AUTO-IMPORT] Checking for startup imports...');

    // Check for git repository in environment variables
    if (ENV_GIT_REPO) {
        console.log('[AUTO-IMPORT] Found git repository in environment variables');
        try {
            await cloneAndImportGitRepo({
                repoUrl: ENV_GIT_REPO,
                branch: ENV_GIT_BRANCH,
                commit: ENV_GIT_COMMIT,
                sshKey: ENV_GIT_SSH_KEY,
                conflictStrategy: ENV_CONFLICT_STRATEGY
            });
        } catch (error) {
            console.error('[AUTO-IMPORT] Error importing from git:', error.message);
        }
    }

    // Check for files in import directory (delete after import on startup)
    await importFromDirectory(IMPORT_DIR, ENV_CONFLICT_STRATEGY, true);
}

/**
 * Import all valid files from a directory (recursively)
 * Supports: .zip files, .json files (data.json format), .xml files (data.xml format)
 * @param {string} directory - Directory to scan for import files
 * @param {string} conflictStrategy - How to handle conflicts: 'skip', 'overwrite', 'duplicate'
 * @param {boolean} deleteAfterImport - If true, delete files and folders after successful import
 */
async function importFromDirectory(directory, conflictStrategy = 'skip', deleteAfterImport = false) {
    if (!fs.existsSync(directory)) {
        return { imported: 0, errors: [], deleted: [] };
    }

    const results = { imported: 0, errors: [], deleted: [] };
    const importedFiles = []; // Track successfully imported files (with their parent folder info)

    const processDirectory = async (dir) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });

        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);

            if (entry.isDirectory()) {
                // Skip .git directories
                if (entry.name === '.git') continue;
                await processDirectory(fullPath);
            } else if (entry.isFile()) {
                // Check if it's a valid import file
                const ext = path.extname(entry.name).toLowerCase();
                const baseName = path.basename(entry.name, ext).toLowerCase();

                try {
                    let imported = false;
                    if (ext === '.zip') {
                        console.log(`[AUTO-IMPORT] Importing ZIP file: ${fullPath}`);
                        await importZipFile(fullPath, conflictStrategy);
                        imported = true;
                    } else if (ext === '.json' && (baseName === 'data' || baseName.includes('export') || baseName.includes('mock'))) {
                        console.log(`[AUTO-IMPORT] Importing JSON file: ${fullPath}`);
                        await importJsonFile(fullPath, conflictStrategy);
                        imported = true;
                    } else if (ext === '.xml' && (baseName === 'data' || baseName.includes('export') || baseName.includes('mock'))) {
                        console.log(`[AUTO-IMPORT] Importing XML file: ${fullPath}`);
                        await importXmlFile(fullPath, conflictStrategy);
                        imported = true;
                    }

                    if (imported) {
                        results.imported++;
                        importedFiles.push({ file: fullPath, dir: dir });
                    }
                } catch (error) {
                    console.error(`[AUTO-IMPORT] Error importing ${fullPath}:`, error.message);
                    results.errors.push({ file: fullPath, error: error.message });
                }
            }
        }
    };

    await processDirectory(directory);

    if (results.imported > 0) {
        console.log(`[AUTO-IMPORT] Imported ${results.imported} file(s) from ${directory}`);
    }

    // Delete imported files and their parent folders if requested
    if (deleteAfterImport && importedFiles.length > 0) {
        console.log(`[AUTO-IMPORT] Cleaning up imported files and folders...`);

        // Collect unique parent directories that should be deleted entirely
        const foldersToDelete = new Set();
        const filesToDelete = [];

        for (const item of importedFiles) {
            // If the file is in a subdirectory of the main import directory, mark the folder for deletion
            if (item.dir !== directory && item.dir !== IMPORT_DIR) {
                // Find the top-level subfolder within the import directory
                let currentDir = item.dir;
                while (path.dirname(currentDir) !== directory && path.dirname(currentDir) !== IMPORT_DIR) {
                    currentDir = path.dirname(currentDir);
                }
                foldersToDelete.add(currentDir);
            } else {
                // File is directly in the import directory, just delete the file
                filesToDelete.push(item.file);
            }
        }

        // Delete entire folders (recursively)
        for (const folder of foldersToDelete) {
            try {
                if (fs.existsSync(folder)) {
                    fs.rmSync(folder, { recursive: true, force: true });
                    results.deleted.push(folder);
                    console.log(`[AUTO-IMPORT] Deleted folder: ${folder}`);
                }
            } catch (error) {
                console.error(`[AUTO-IMPORT] Error deleting folder ${folder}:`, error.message);
            }
        }

        // Delete individual files that were directly in the import directory
        for (const filePath of filesToDelete) {
            try {
                if (fs.existsSync(filePath)) {
                    fs.unlinkSync(filePath);
                    results.deleted.push(filePath);
                    console.log(`[AUTO-IMPORT] Deleted file: ${filePath}`);
                }
            } catch (error) {
                console.error(`[AUTO-IMPORT] Error deleting file ${filePath}:`, error.message);
            }
        }

        console.log(`[AUTO-IMPORT] Cleanup complete. Deleted ${results.deleted.length} item(s)`);
    }

    return results;
}

async function importJsonFile(filePath, conflictStrategy = 'skip') {
    return transfer.importData(transfer.parseExport('json', fs.readFileSync(filePath, 'utf8')), { conflictStrategy });
}

async function importXmlFile(filePath, conflictStrategy = 'skip') {
    return transfer.importData(transfer.parseExport('xml', fs.readFileSync(filePath, 'utf8')), { conflictStrategy });
}

async function importZipFile(filePath, conflictStrategy = 'skip') {
    return transfer.importZip(fs.readFileSync(filePath), { conflictStrategy, importFiles: true });
}

/**
 * Clone a git repository and import its contents
 */
async function cloneAndImportGitRepo(options) {
    const { repoUrl, branch, commit, sshKey, conflictStrategy = 'skip' } = options;

    if (!repoUrl) {
        throw new Error('Repository URL is required');
    }

    const cloneDir = path.join(IMPORT_DIR, `git_clone_${Date.now()}`);

    try {
        console.log(`[AUTO-IMPORT] Cloning repository: ${repoUrl}`);

        const gitEnv = { ...process.env };
        if (sshKey) {
            const sshKeyPath = path.join(IMPORT_DIR, `ssh_key_${Date.now()}`);
            fs.writeFileSync(sshKeyPath, sshKey, { mode: 0o600 });
            gitEnv.GIT_SSH_COMMAND = `ssh -i "${sshKeyPath}" -o StrictHostKeyChecking=no`;
        }

        execFileSync('git', gitCloneArguments({ repoUrl, branch, cloneDir }), {
            env: gitEnv,
            stdio: 'pipe',
            timeout: 120000
        });

        console.log(`[AUTO-IMPORT] Repository cloned to: ${cloneDir}`);

        if (commit) {
            console.log(`[AUTO-IMPORT] Checking out commit: ${commit}`);
            execFileSync('git', ['checkout', '--quiet', assertGitRef(commit, 'commit'), '--'], {
                cwd: cloneDir,
                env: gitEnv,
                stdio: 'pipe'
            });
        }

        // Import files from cloned directory
        const results = await importFromDirectory(cloneDir, conflictStrategy);

        return results;

    } finally {
        // Clean up cloned directory
        if (fs.existsSync(cloneDir)) {
            console.log(`[AUTO-IMPORT] Cleaning up cloned repository: ${cloneDir}`);
            fs.rmSync(cloneDir, { recursive: true, force: true });
        }

        // Clean up SSH key if created
        const sshKeyFiles = fs.readdirSync(IMPORT_DIR).filter(f => f.startsWith('ssh_key_'));
        for (const keyFile of sshKeyFiles) {
            fs.unlinkSync(path.join(IMPORT_DIR, keyFile));
        }
    }
}

/**
 * Clone a git repository via API (async, for UI usage)
 */
function cloneGitRepoAsync(options) {
    return new Promise((resolve, reject) => {
        cloneAndImportGitRepo(options)
            .then(resolve)
            .catch(reject);
    });
}

function assertGitRef(value, what) {
    const ref = String(value);
    if (!/^[A-Za-z0-9._\/-]+$/.test(ref) || ref.startsWith('-') || ref.includes('..')) {
        throw new Error(`Invalid git ${what}: ${ref}`);
    }
    return ref;
}

function gitCloneArguments({ repoUrl, branch, cloneDir }) {
    const url = String(repoUrl);
    if (url.startsWith('-')) throw new Error(`Invalid repository URL: ${url}`);
    const args = ['clone', '--depth', '1'];
    if (branch) args.push('--branch', assertGitRef(branch, 'branch'));
    args.push('--', url, cloneDir);
    return args;
}

module.exports = {
    init,
    runStartupImport,
    importFromDirectory,
    importZipFile,
    cloneAndImportGitRepo,
    cloneGitRepoAsync,
    gitCloneArguments,
    IMPORT_DIR
};
