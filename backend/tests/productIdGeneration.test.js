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
const Counter = require('../src/models/counter');
const { signAuthToken } = require('../src/config/jwt');
const {
    getCategoryPrefix,
    formatSequentialProductId,
    previewNextProductId,
    createProductWithGeneratedId
} = require('../src/utils/productIdGenerator');

const clone = (v) => JSON.parse(JSON.stringify(v));

const productStore = new Map();
const counterStore = new Map();

const origAdminFindById = Admin.findById;
const origProductFind = Product.find;
const origProductCreate = Product.create;
const origCounterFindById = Counter.findById;
const origCounterFindOneAndUpdate = Counter.findOneAndUpdate;

const adminId = '6b12985ad1c5ea2e31380101';
const nonAdminId = '6b12985ad1c5ea2e31380102';

let server;
let baseUrl;
let adminToken;
let nonAdminToken;
let injectedDuplicateFailures = 0;
let simulatedFindDelayMs = 0;

const baseProductPayload = (overrides = {}) => ({
    title: 'Royal Kundan Heritage Piece',
    category: 'Necklaces',
    categorySlug: 'necklaces',
    materialCategory: 'gold',
    priceINR: 125000,
    material: '22K Yellow Gold',
    image: 'https://res.cloudinary.com/luxeaura/image/upload/v1/sample.jpg',
    description: 'Handcrafted heritage jewellery piece created in the Jaipur atelier.',
    ...overrides
});

const postProduct = async (body, token = adminToken) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
    });
    const data = await res.json();
    return { status: res.status, body: data };
};

const getNextId = async (category, token = adminToken) => {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const query = category !== undefined ? `?category=${encodeURIComponent(category)}` : '';
    const res = await fetch(`${baseUrl}/api/products/next-id${query}`, {
        method: 'GET',
        headers
    });
    const data = await res.json();
    return { status: res.status, body: data };
};

describe('Sequential Product ID / SKU Generation & Endpoints', () => {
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

        Product.find = (filter = {}) => {
            const run = async () => {
                if (simulatedFindDelayMs > 0) {
                    await new Promise((r) => setTimeout(r, simulatedFindDelayMs));
                }
                const results = [];
                for (const prod of productStore.values()) {
                    if (filter.id instanceof RegExp) {
                        if (!filter.id.test(String(prod.id || ''))) continue;
                    } else if (filter.id !== undefined && prod.id !== filter.id) {
                        continue;
                    }
                    results.push(clone(prod));
                }
                return results;
            };

            return {
                select: () => ({
                    lean: run,
                    then: (resolve, reject) => run().then(resolve, reject)
                }),
                lean: run,
                then: (resolve, reject) => run().then(resolve, reject)
            };
        };

        Product.create = async (doc) => {
            if (injectedDuplicateFailures > 0) {
                injectedDuplicateFailures -= 1;
                const dupErr = new Error(
                    `E11000 duplicate key error collection: products index: id_1 dup key: { id: "${doc.id}" }`
                );
                dupErr.code = 11000;
                dupErr.keyPattern = { id: 1 };
                dupErr.keyValue = { id: doc.id };
                throw dupErr;
            }

            if (productStore.has(doc.id)) {
                const dupErr = new Error(
                    `E11000 duplicate key error collection: products index: id_1 dup key: { id: "${doc.id}" }`
                );
                dupErr.code = 11000;
                dupErr.keyPattern = { id: 1 };
                dupErr.keyValue = { id: doc.id };
                throw dupErr;
            }

            const saved = {
                _id: new mongoose.Types.ObjectId().toString(),
                ...clone(doc),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
            productStore.set(saved.id, saved);
            return clone(saved);
        };

        Counter.findById = (id) => ({
            lean: async () => (counterStore.has(id) ? clone(counterStore.get(id)) : null),
            then: (resolve, reject) =>
                Promise.resolve(counterStore.has(id) ? clone(counterStore.get(id)) : null).then(resolve, reject)
        });

        Counter.findOneAndUpdate = async (filter, update) => {
            const id = filter._id;
            let doc = counterStore.get(id);
            if (!doc) {
                doc = { _id: id, seq: 0 };
            }
            if (update.$max && typeof update.$max.seq === 'number') {
                doc.seq = Math.max(doc.seq, update.$max.seq);
            }
            if (update.$inc && typeof update.$inc.seq === 'number') {
                doc.seq += update.$inc.seq;
            }
            counterStore.set(id, doc);
            return clone(doc);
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
        counterStore.clear();
        injectedDuplicateFailures = 0;
        simulatedFindDelayMs = 0;
    });

    after(async () => {
        Admin.findById = origAdminFindById;
        Product.find = origProductFind;
        Product.create = origProductCreate;
        Counter.findById = origCounterFindById;
        Counter.findOneAndUpdate = origCounterFindOneAndUpdate;
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('1. Maps known categories and fallback categories cleanly to uppercase prefixes', () => {
        assert.equal(getCategoryPrefix('Necklace'), 'NECK');
        assert.equal(getCategoryPrefix('Necklaces'), 'NECK');
        assert.equal(getCategoryPrefix('neck'), 'NECK');
        assert.equal(getCategoryPrefix('Gold Necklaces'), 'NECK');

        assert.equal(getCategoryPrefix('Earring'), 'EARR');
        assert.equal(getCategoryPrefix('Earrings'), 'EARR');
        assert.equal(getCategoryPrefix('Drop Earrings'), 'EARR');

        assert.equal(getCategoryPrefix('Ring'), 'RING');
        assert.equal(getCategoryPrefix('Rings'), 'RING');
        assert.equal(getCategoryPrefix('Solitaire Ring'), 'RING');

        assert.equal(getCategoryPrefix('Bracelet'), 'BRAC');
        assert.equal(getCategoryPrefix('Bracelets'), 'BRAC');
        assert.equal(getCategoryPrefix('Bangle'), 'BRAC');
        assert.equal(getCategoryPrefix('Bangles'), 'BRAC');

        assert.equal(getCategoryPrefix('Pendant'), 'CHAI');
        assert.equal(getCategoryPrefix('Pendants'), 'CHAI');
        assert.equal(getCategoryPrefix('Chain'), 'CHAI');
        assert.equal(getCategoryPrefix('Chains'), 'CHAI');

        // Fallbacks
        assert.equal(getCategoryPrefix('Anklets'), 'ANKL');
        assert.equal(getCategoryPrefix('Brooch'), 'BROO');
        assert.equal(getCategoryPrefix('Pin'), 'PINX');
        assert.equal(getCategoryPrefix('1234'), 'PROD');
        assert.equal(getCategoryPrefix('   '), 'PROD');
        assert.equal(getCategoryPrefix(null), 'PROD');

        // Formatting padding checks
        assert.equal(formatSequentialProductId('NECK', 1), 'NECK-01');
        assert.equal(formatSequentialProductId('NECK', 9), 'NECK-09');
        assert.equal(formatSequentialProductId('NECK', 10), 'NECK-10');
        assert.equal(formatSequentialProductId('NECK', 100), 'NECK-100');
    });

    it('2. Generates sequential IDs (NECK-01, NECK-02, ...) and respects existing case-insensitive IDs', async () => {
        // First creation starts at NECK-01
        const r1 = await postProduct(baseProductPayload({ category: 'Necklaces', categorySlug: 'necklaces' }));
        assert.equal(r1.status, 201);
        assert.equal(r1.body.success, true);
        assert.equal(r1.body.productId, 'NECK-01');
        assert.equal(r1.body.product.id, 'NECK-01');

        // Second creation increments to NECK-02 (even when id: '' or id: null is sent)
        const r2 = await postProduct(baseProductPayload({ id: '', category: 'Necklaces', categorySlug: 'necklaces' }));
        assert.equal(r2.status, 201);
        assert.equal(r2.body.product.id, 'NECK-02');

        // Independent category prefix starts at EARR-01
        const r3 = await postProduct(baseProductPayload({ id: null, category: 'Earrings', categorySlug: 'earrings' }));
        assert.equal(r3.status, 201);
        assert.equal(r3.body.product.id, 'EARR-01');

        // Existing legacy lowercase ID neck-08 jumps next Necklace to NECK-09, ignoring silv-neck-01
        productStore.set('neck-08', { id: 'neck-08', category: 'Necklaces' });
        productStore.set('silv-neck-01', { id: 'silv-neck-01', category: 'Necklaces' });

        const preview = await previewNextProductId('Necklaces');
        assert.equal(preview.nextId, 'NECK-09');

        const r4 = await postProduct(baseProductPayload({ category: 'Necklaces', categorySlug: 'necklaces' }));
        assert.equal(r4.status, 201);
        assert.equal(r4.body.product.id, 'NECK-09');

        const r5 = await postProduct(baseProductPayload({ category: 'Necklaces', categorySlug: 'necklaces' }));
        assert.equal(r5.status, 201);
        assert.equal(r5.body.product.id, 'NECK-10');
    });

    it('3. GET /api/products/next-id previews upcoming ID per category and enforces admin auth', async () => {
        const unauthRes = await getNextId('Necklaces', null);
        assert.equal(unauthRes.status, 401);

        const forbiddenRes = await getNextId('Necklaces', nonAdminToken);
        assert.equal(forbiddenRes.status, 403);

        productStore.set('NECK-01', { id: 'NECK-01', category: 'Necklaces' });
        productStore.set('ring-03', { id: 'ring-03', category: 'Rings' });

        const neckPreview = await getNextId('Necklaces');
        assert.equal(neckPreview.status, 200);
        assert.equal(neckPreview.body.success, true);
        assert.equal(neckPreview.body.prefix, 'NECK');
        assert.equal(neckPreview.body.nextId, 'NECK-02');

        const ringPreview = await getNextId('Rings');
        assert.equal(ringPreview.status, 200);
        assert.equal(ringPreview.body.prefix, 'RING');
        assert.equal(ringPreview.body.nextId, 'RING-04');

        const banglePreview = await getNextId('Bangles');
        assert.equal(banglePreview.status, 200);
        assert.equal(banglePreview.body.prefix, 'BRAC');
        assert.equal(banglePreview.body.nextId, 'BRAC-01');

        const pendantPreview = await getNextId('Pendants');
        assert.equal(pendantPreview.status, 200);
        assert.equal(pendantPreview.body.prefix, 'CHAI');
        assert.equal(pendantPreview.body.nextId, 'CHAI-01');
    });

    it('4. Automatically retries on duplicate key collision (E11000) and generates unique sequential IDs under concurrency', async () => {
        // Simulate 2 duplicate-key collisions (e.g., another instance inserted NECK-01 and NECK-02 mid-flight)
        injectedDuplicateFailures = 2;

        const retryRes = await postProduct(baseProductPayload({ category: 'Necklaces', categorySlug: 'necklaces' }));
        assert.equal(retryRes.status, 201);
        assert.equal(retryRes.body.product.id, 'NECK-03');

        // Now test 5 concurrent creations with async DB read delay
        productStore.clear();
        counterStore.clear();
        simulatedFindDelayMs = 15;

        const concurrentResponses = await Promise.all(
            Array.from({ length: 5 }, (_, idx) =>
                postProduct(
                    baseProductPayload({
                        title: `Concurrent Ring ${idx + 1}`,
                        category: 'Rings',
                        categorySlug: 'rings'
                    })
                )
            )
        );

        for (const res of concurrentResponses) {
            assert.equal(res.status, 201);
        }
        const generatedIds = concurrentResponses.map((r) => r.body.product.id).sort();
        assert.deepEqual(generatedIds, ['RING-01', 'RING-02', 'RING-03', 'RING-04', 'RING-05']);
    });

    it('5. Supports optional legacy custom ID when explicitly provided and returns 409 on custom ID collision', async () => {
        const customRes = await postProduct(
            baseProductPayload({
                id: 'legacy-heirloom-99',
                category: 'Necklaces',
                categorySlug: 'necklaces'
            })
        );
        assert.equal(customRes.status, 201);
        assert.equal(customRes.body.product.id, 'legacy-heirloom-99');

        const dupCustomRes = await postProduct(
            baseProductPayload({
                id: 'legacy-heirloom-99',
                category: 'Necklaces',
                categorySlug: 'necklaces'
            })
        );
        assert.equal(dupCustomRes.status, 409);
        assert.equal(dupCustomRes.body.success, false);
    });

    it('6. Works safely even when Counter model is unavailable (fallback to Product scan + retry)', async () => {
        const saved = await createProductWithGeneratedId(
            baseProductPayload({ category: 'Bracelets', categorySlug: 'bracelets' }),
            {
                ProductModel: Product,
                CounterModel: { findOneAndUpdate: mongoose.Model.findOneAndUpdate }
            }
        );
        assert.equal(saved.id, 'BRAC-01');
    });
});
