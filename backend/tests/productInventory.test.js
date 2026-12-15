const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');

const app = require('../src/app');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const { signAuthToken } = require('../src/config/jwt');

const clone = (v) => JSON.parse(JSON.stringify(v));

const matchesFilter = (doc, filter) => {
    if (!doc || !filter) return false;
    for (const [key, val] of Object.entries(filter)) {
        if (key === '$or') {
            if (!Array.isArray(val) || !val.some((sub) => matchesFilter(doc, sub))) {
                return false;
            }
            continue;
        }
        if (key === '_id') {
            if (String(doc._id) !== String(val)) return false;
            continue;
        }
        if (doc[key] !== val) {
            return false;
        }
    }
    return true;
};

const productStore = new Map();
const origAdminFindById = Admin.findById;
const origProductFindOne = Product.findOne;
const origProductFindOneAndUpdate = Product.findOneAndUpdate;

const adminId = '6b12985ad1c5ea2e31380099';
const nonAdminId = '6b12985ad1c5ea2e31380098';
const neckObjectId = '6b0829ff94835c0404308a34';

let server;
let baseUrl;
let adminToken;
let nonAdminToken;

const patchInventory = async (id, body, token = adminToken) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${baseUrl}/api/products/${encodeURIComponent(id)}/inventory`, {
        method: 'PATCH',
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    return { status: res.status, body: data };
};

describe('Admin Product Inventory Updates (PATCH /api/products/:id/inventory)', () => {
    before(async () => {
        Admin.findById = (id) => ({
            select: async () => {
                if (String(id) === adminId) {
                    return {
                        _id: adminId,
                        name: 'Atelier Admin',
                        email: 'admin@luxeaura.test',
                        role: 'admin',
                        isActive: true
                    };
                }
                if (String(id) === nonAdminId) {
                    return {
                        _id: nonAdminId,
                        name: 'Staff Viewer',
                        email: 'staff@luxeaura.test',
                        role: 'user',
                        isActive: true
                    };
                }
                return null;
            }
        });

        Product.findOne = async (filter) => {
            for (const prod of productStore.values()) {
                if (matchesFilter(prod, filter)) {
                    return clone(prod);
                }
            }
            return null;
        };

        Product.findOneAndUpdate = async (filter, update) => {
            for (const prod of productStore.values()) {
                if (matchesFilter(prod, filter)) {
                    if (update.$set) {
                        Object.assign(prod, clone(update.$set));
                    }
                    if (update.$push?.inventoryLogs) {
                        if (!Array.isArray(prod.inventoryLogs)) {
                            prod.inventoryLogs = [];
                        }
                        const logEntry = clone(update.$push.inventoryLogs);
                        if (!logEntry._id) {
                            logEntry._id = new mongoose.Types.ObjectId().toString();
                        }
                        prod.inventoryLogs.push(logEntry);
                    }
                    return clone(prod);
                }
            }
            return null;
        };

        adminToken = signAuthToken({ id: adminId, role: 'admin' });
        nonAdminToken = signAuthToken({ id: nonAdminId, role: 'user' });

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    beforeEach(() => {
        productStore.clear();
        productStore.set('neck-03', {
            _id: neckObjectId,
            id: 'neck-03',
            title: 'Moon silver elegant necklace',
            category: 'Necklaces',
            priceINR: 1200,
            stockQuantity: null,
            inventoryConfigured: false,
            inventoryUpdatedAt: null,
            inventoryLogs: [],
            isActive: true
        });
    });

    after(async () => {
        Admin.findById = origAdminFindById;
        Product.findOne = origProductFindOne;
        Product.findOneAndUpdate = origProductFindOneAndUpdate;
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('1. Configures inventory by custom slug id with omitted or empty reason', async () => {
        const res = await patchInventory('neck-03', { stockQuantity: 500 });
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.message, 'Product inventory updated successfully');
        assert.equal(res.body.product.id, 'neck-03');
        assert.equal(res.body.product.stockQuantity, 500);
        assert.equal(res.body.product.inventoryConfigured, true);
        assert.equal(res.body.product.inventoryLogs.length, 1);
        assert.equal(res.body.product.inventoryLogs[0].action, 'initial_setup');
        assert.equal(res.body.product.inventoryLogs[0].previousQuantity, null);
        assert.equal(res.body.product.inventoryLogs[0].newQuantity, 500);
        assert.equal(res.body.product.inventoryLogs[0].delta, 500);
        assert.equal(res.body.product.inventoryLogs[0].reason, 'Initial inventory setup by admin');
        assert.equal(res.body.product.inventoryLogs[0].actorName, 'Atelier Admin');
    });

    it('2. Adjusts inventory by custom slug id when reason is empty string or null', async () => {
        await patchInventory('neck-03', { stockQuantity: 500, reason: '' });

        const adjustRes = await patchInventory('neck-03', { stockQuantity: 425, reason: '   ' });
        assert.equal(adjustRes.status, 200);
        assert.equal(adjustRes.body.product.stockQuantity, 425);
        assert.equal(adjustRes.body.product.inventoryLogs.length, 2);

        const latestLog = adjustRes.body.product.inventoryLogs[1];
        assert.equal(latestLog.action, 'admin_adjustment');
        assert.equal(latestLog.previousQuantity, 500);
        assert.equal(latestLog.newQuantity, 425);
        assert.equal(latestLog.delta, -75);
        assert.equal(latestLog.reason, 'Manual inventory adjustment by admin');

        const nullReasonRes = await patchInventory('neck-03', { stockQuantity: 0, reason: null });
        assert.equal(nullReasonRes.status, 200);
        assert.equal(nullReasonRes.body.product.stockQuantity, 0);
        assert.equal(
            nullReasonRes.body.product.inventoryLogs[2].reason,
            'Manual inventory adjustment by admin'
        );
    });

    it('3. Updates inventory by MongoDB _id and preserves custom trimmed reason', async () => {
        const res = await patchInventory(neckObjectId, {
            stockQuantity: 12,
            reason: '  Verified stock from Jaipur vault  '
        });

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.product._id, neckObjectId);
        assert.equal(res.body.product.id, 'neck-03');
        assert.equal(res.body.product.stockQuantity, 12);
        assert.equal(res.body.product.inventoryLogs.length, 1);
        assert.equal(res.body.product.inventoryLogs[0].reason, 'Verified stock from Jaipur vault');
    });

    it('4. Rejects invalid stockQuantity, non-string reason, and missing product with clear messages', async () => {
        for (const badQty of [undefined, null, '', '   ', -1, 2.5, true, false, []]) {
            const res = await patchInventory('neck-03', { stockQuantity: badQty });
            assert.equal(res.status, 400);
            assert.equal(res.body.success, false);
            assert.equal(res.body.message, 'stockQuantity must be a valid non-negative integer');
        }

        const badReasonRes = await patchInventory('neck-03', { stockQuantity: 10, reason: 12345 });
        assert.equal(badReasonRes.status, 400);
        assert.equal(badReasonRes.body.message, 'reason must be a text string');

        const missingSlugRes = await patchInventory('does-not-exist', { stockQuantity: 10 });
        assert.equal(missingSlugRes.status, 404);
        assert.equal(missingSlugRes.body.message, 'Product not found');

        const missingOidRes = await patchInventory('6b0829ff94835c0404309999', { stockQuantity: 10 });
        assert.equal(missingOidRes.status, 404);
        assert.equal(missingOidRes.body.message, 'Product not found');
    });

    it('5. Enforces admin auth and allows CORS PATCH preflight from frontend origin', async () => {
        const unauthRes = await patchInventory('neck-03', { stockQuantity: 500 }, null);
        assert.equal(unauthRes.status, 401);
        assert.equal(unauthRes.body.message, 'Access denied. Please login first.');

        const forbiddenRes = await patchInventory('neck-03', { stockQuantity: 500 }, nonAdminToken);
        assert.equal(forbiddenRes.status, 403);
        assert.equal(forbiddenRes.body.message, 'Access denied. Admin permission required.');

        const preflightRes = await fetch(`${baseUrl}/api/products/neck-03/inventory`, {
            method: 'OPTIONS',
            headers: {
                Origin: 'http://localhost:4200',
                'Access-Control-Request-Method': 'PATCH',
                'Access-Control-Request-Headers': 'Content-Type, Authorization'
            }
        });
        assert.equal(preflightRes.status, 204);
        assert.equal(preflightRes.headers.get('access-control-allow-origin'), 'http://localhost:4200');
        assert.match(preflightRes.headers.get('access-control-allow-methods') || '', /PATCH/);
        assert.match(preflightRes.headers.get('access-control-allow-headers') || '', /Authorization/i);
    });
});
