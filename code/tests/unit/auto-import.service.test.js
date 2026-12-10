const { gitCloneArguments } = require('../../services/auto-import.service');

describe('auto-import: clonar sin pasar por un shell', () => {
    test('separa la URL con -- para que no se lea como una opción de git', () => {
        expect(gitCloneArguments({ repoUrl: 'https://example.com/mocks.git', branch: 'main', cloneDir: '/tmp/c' }))
            .toEqual(['clone', '--depth', '1', '--branch', 'main', '--', 'https://example.com/mocks.git', '/tmp/c']);
    });

    test('una URL con comillas o punto y coma llega a git tal cual, sin ejecutar nada', () => {
        const args = gitCloneArguments({ repoUrl: 'https://x/a.git"; touch /tmp/pwned; "', cloneDir: '/tmp/c' });
        expect(args).toContain('https://x/a.git"; touch /tmp/pwned; "');
    });

    test('rechaza ramas y URLs que git tomaría por opciones', () => {
        expect(() => gitCloneArguments({ repoUrl: '--upload-pack=touch /tmp/x', cloneDir: '/tmp/c' })).toThrow(/Invalid repository URL/);
        expect(() => gitCloneArguments({ repoUrl: 'https://x/a.git', branch: '--upload-pack=x', cloneDir: '/tmp/c' })).toThrow(/Invalid git branch/);
        expect(() => gitCloneArguments({ repoUrl: 'https://x/a.git', branch: 'main; rm -rf /', cloneDir: '/tmp/c' })).toThrow(/Invalid git branch/);
    });
});
