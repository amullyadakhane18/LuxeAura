const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
}

const app = require('../src/app');

describe('CORS Policy Enforcement & Local Dev Origin Support', () => {
    let server;
    let baseUrl;
    const savedEnv = {
        NODE_ENV: process.env.NODE_ENV,
        ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
        STRICT_CORS_ORIGINS: process.env.STRICT_CORS_ORIGINS
    };

    const restoreEnv = () => {
        for (const [key, value] of Object.entries(savedEnv)) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    };

    before(async () => {
        await new Promise((resolve) => {
            server = http.createServer(app);
            server.listen(0, '127.0.0.1', () => {
                const { port } = server.address();
                baseUrl = `http://127.0.0.1:${port}`;
                resolve();
            });
        });
    });

    afterEach(() => {
        restoreEnv();
    });

    after(async () => {
        restoreEnv();
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('1. Allows configured origins and dynamic local dev loopback origins outside production', async () => {
        delete process.env.NODE_ENV;
        delete process.env.STRICT_CORS_ORIGINS;
        process.env.ALLOWED_ORIGINS = 'http://localhost:4200';

        const allowedOrigins = [
            'http://localhost:4200',
            'http://localhost:52167',
            'http://127.0.0.1:4200',
            'http://127.0.0.1:52167',
            'http://[::1]:52167'
        ];

        for (const origin of allowedOrigins) {
            const res = await fetch(`${baseUrl}/api/health`, {
                headers: { Origin: origin }
            });
            assert.equal(res.status, 200, `Expected 200 for local dev origin ${origin}`);
            assert.equal(res.headers.get('access-control-allow-origin'), origin);
        }

        const preflightRes = await fetch(`${baseUrl}/api/orders`, {
            method: 'OPTIONS',
            headers: {
                Origin: 'http://localhost:52167',
                'Access-Control-Request-Method': 'POST',
                'Access-Control-Request-Headers': 'Content-Type, Authorization, Idempotency-Key'
            }
        });
        assert.equal(preflightRes.status, 204);
        assert.equal(
            preflightRes.headers.get('access-control-allow-origin'),
            'http://localhost:52167'
        );
    });

    it('2. Rejects unauthorized external and lookalike localhost origins with 403', async () => {
        delete process.env.NODE_ENV;
        delete process.env.STRICT_CORS_ORIGINS;
        process.env.ALLOWED_ORIGINS = 'http://localhost:4200';

        const disallowedOrigins = [
            'https://evil.example.com',
            'https://localhost.evil.example.com',
            'http://localhost.attacker.test:4200',
            'http://user:pass@localhost:4200',
            'null'
        ];

        for (const origin of disallowedOrigins) {
            const res = await fetch(`${baseUrl}/api/health`, {
                headers: { Origin: origin }
            });
            assert.equal(res.status, 403, `Expected 403 for origin ${origin}`);
            const body = await res.json();
            assert.equal(body.success, false);
            assert.equal(body.message, 'Origin not allowed by CORS');
        }
    });

    it('3. Enforces strict ALLOWED_ORIGINS allowlist when NODE_ENV is production or STRICT_CORS_ORIGINS=true', async () => {
        process.env.NODE_ENV = 'production';
        process.env.ALLOWED_ORIGINS = 'https://shop.luxeaura.example';

        const prodAllowed = await fetch(`${baseUrl}/api/health`, {
            headers: { Origin: 'https://shop.luxeaura.example' }
        });
        assert.equal(prodAllowed.status, 200);
        assert.equal(
            prodAllowed.headers.get('access-control-allow-origin'),
            'https://shop.luxeaura.example'
        );

        const prodRejectedLocalhost = await fetch(`${baseUrl}/api/health`, {
            headers: { Origin: 'http://localhost:52167' }
        });
        assert.equal(prodRejectedLocalhost.status, 403);

        process.env.NODE_ENV = 'development';
        process.env.STRICT_CORS_ORIGINS = 'true';
        process.env.ALLOWED_ORIGINS = 'http://localhost:4200';

        const strictAllowed = await fetch(`${baseUrl}/api/health`, {
            headers: { Origin: 'http://localhost:4200' }
        });
        assert.equal(strictAllowed.status, 200);

        const strictRejected = await fetch(`${baseUrl}/api/health`, {
            headers: { Origin: 'http://localhost:52167' }
        });
        assert.equal(strictRejected.status, 403);
    });
});
