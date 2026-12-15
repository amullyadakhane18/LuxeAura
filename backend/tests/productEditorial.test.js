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

const clone = (v) => JSON.parse(JSON.stringify(v));

const matchesCondition = (doc, filter = {}) => {
    if (!doc) return false;
    for (const [key, cond] of Object.entries(filter)) {
        if (key === '$and') {
            if (!Array.isArray(cond) || !cond.every((sub) => matchesCondition(doc, sub))) {
                return false;
            }
            continue;
        }
        if (key === '$or') {
            if (!Array.isArray(cond) || !cond.some((sub) => matchesCondition(doc, sub))) {
                return false;
            }
            continue;
        }
        const hasProp = Object.prototype.hasOwnProperty.call(doc, key);
        const val = doc[key];
        if (
            cond &&
            typeof cond === 'object' &&
            !Array.isArray(cond) &&
            !(cond instanceof Date) &&
            !(cond instanceof RegExp)
        ) {
            if (cond.$exists === false && hasProp && val !== undefined) return false;
            if (cond.$exists === true && (!hasProp || val === undefined)) return false;
            if (cond.$ne !== undefined && val === cond.$ne) return false;
            if (cond.$gte !== undefined && (typeof val !== 'number' || val < cond.$gte)) return false;
            if (cond.$lte !== undefined && (typeof val !== 'number' || val > cond.$lte)) return false;
        } else if (cond instanceof RegExp) {
            if (!cond.test(String(val ?? ''))) return false;
        } else if (val !== cond) {
            return false;
        }
    }
    return true;
};

const productStore = new Map();
const counterStore = new Map();

const origAdminFindById = Admin.findById;
const origProductFind = Product.find;
const origProductCountDocuments = Product.countDocuments;
const origProductFindOne = Product.findOne;
const origProductCreate = Product.create;
const origProductFindOneAndUpdate = Product.findOneAndUpdate;
const origCounterFindById = Counter.findById;
const origCounterFindOneAndUpdate = Counter.findOneAndUpdate;

const adminId = '6b12985ad1c5ea2e31380201';

let server;
let baseUrl;
let adminToken;

const baseProductPayload = (overrides = {}) => ({
    title: 'Maharani Emerald Editorial Choker',
    category: 'Necklaces',
    categorySlug: 'necklaces',
    materialCategory: 'gold',
    priceINR: 185000,
    material: '22K Yellow Gold',
    image: 'https://res.cloudinary.com/luxeaura/image/upload/v1/editorial-choker.jpg',
    description: 'Handcrafted heirloom choker featured in the Maison editorial gallery.',
    stockQuantity: 4,
    ...overrides
});

const makeProductQuery = (list) => {
    let current = clone(list);
    const chain = {
        sort: (sortObj = {}) => {
            const entries = Object.entries(sortObj);
            if (entries.length > 0) {
                current.sort((a, b) => {
                    for (const [field, dir] of entries) {
                        const av = a[field] ?? '';
                        const bv = b[field] ?? '';
                        if (av < bv) return dir < 0 ? 1 : -1;
                        if (av > bv) return dir < 0 ? -1 : 1;
                    }
                    return 0;
                });
            }
            return chain;
        },
        skip: (n) => {
            current = current.slice(n);
            return chain;
        },
        limit: (n) => {
            current = current.slice(0, n);
            return chain;
        },
        select: () => chain,
        lean: async () => current,
        then: (resolve, reject) => Promise.resolve(current).then(resolve, reject)
    };
    return chain;
};

describe('Home Editorial Feature (isEditorial schema, API & filtering)', () => {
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
                return null;
            }
        });

        Product.find = (filter = {}) => {
            const matched = [];
            for (const prod of productStore.values()) {
                if (matchesCondition(prod, filter)) {
                    matched.push(prod);
                }
            }
            return makeProductQuery(matched);
        };

        Product.countDocuments = async (filter = {}) => {
            let count = 0;
            for (const prod of productStore.values()) {
                if (matchesCondition(prod, filter)) {
                    count += 1;
                }
            }
            return count;
        };

        Product.findOne = (filter = {}) => {
            const run = async () => {
                for (const prod of productStore.values()) {
                    if (matchesCondition(prod, filter)) {
                        return clone(prod);
                    }
                }
                return null;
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
            const now = new Date().toISOString();
            const saved = {
                _id: new mongoose.Types.ObjectId().toString(),
                isEditorial: false,
                editorialTag: '',
                isEditorialChoice: false,
                isActive: true,
                ...clone(doc),
                createdAt: now,
                updatedAt: now
            };
            productStore.set(saved.id, saved);
            return clone(saved);
        };

        Product.findOneAndUpdate = async (filter, update) => {
            for (const prod of productStore.values()) {
                if (matchesCondition(prod, filter)) {
                    if (update.$set) {
                        Object.assign(prod, clone(update.$set));
                    }
                    if (update.$push?.inventoryLogs) {
                        if (!Array.isArray(prod.inventoryLogs)) prod.inventoryLogs = [];
                        prod.inventoryLogs.push(clone(update.$push.inventoryLogs));
                    }
                    prod.updatedAt = new Date().toISOString();
                    return clone(prod);
                }
            }
            return null;
        };

        Counter.findById = (id) => ({
            lean: async () => (counterStore.has(id) ? clone(counterStore.get(id)) : null),
            then: (resolve, reject) =>
                Promise.resolve(counterStore.has(id) ? clone(counterStore.get(id)) : null).then(resolve, reject)
        });

        Counter.findOneAndUpdate = async (filter, update) => {
            const id = filter._id;
            let doc = counterStore.get(id) || { _id: id, seq: 0 };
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

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    beforeEach(() => {
        productStore.clear();
        counterStore.clear();
    });

    after(async () => {
        Admin.findById = origAdminFindById;
        Product.find = origProductFind;
        Product.countDocuments = origProductCountDocuments;
        Product.findOne = origProductFindOne;
        Product.create = origProductCreate;
        Product.findOneAndUpdate = origProductFindOneAndUpdate;
        Counter.findById = origCounterFindById;
        Counter.findOneAndUpdate = origCounterFindOneAndUpdate;
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('1. Creates products with JSON boolean isEditorial & editorialTag (defaulting to false)', async () => {
        const editorialRes = await fetch(`${baseUrl}/api/products`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify(
                baseProductPayload({
                    isEditorial: true,
                    editorialTag: "Editor's Pick"
                })
            )
        });
        const editorialBody = await editorialRes.json();
        assert.equal(editorialRes.status, 201);
        assert.equal(editorialBody.product.id, 'NECK-01');
        assert.equal(editorialBody.product.isEditorial, true);
        assert.equal(editorialBody.product.isEditorialChoice, true);
        assert.equal(editorialBody.product.editorialTag, "Editor's Pick");

        const standardRes = await fetch(`${baseUrl}/api/products`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify(
                baseProductPayload({
                    title: 'Standard Gold Band',
                    category: 'Rings',
                    categorySlug: 'rings'
                })
            )
        });
        const standardBody = await standardRes.json();
        assert.equal(standardRes.status, 201);
        assert.equal(standardBody.product.id, 'RING-01');
        assert.equal(standardBody.product.isEditorial, false);
        assert.equal(standardBody.product.isEditorialChoice, false);
    });

    it('2. Creates and updates products via multipart/form-data with string "true" and "false" for isEditorial', async () => {
        const createForm = new FormData();
        createForm.append('title', 'FormData Royal Solitaire');
        createForm.append('category', 'Rings');
        createForm.append('categorySlug', 'rings');
        createForm.append('materialCategory', 'diamond');
        createForm.append('priceINR', '245000');
        createForm.append('material', '18K White Gold');
        createForm.append('image', 'https://res.cloudinary.com/luxeaura/image/upload/v1/solitaire.jpg');
        createForm.append('description', 'Multipart uploaded heirloom solitaire ring.');
        createForm.append('stockQuantity', '3');
        createForm.append('isEditorial', 'true');
        createForm.append('editorialTag', 'Atelier Spotlight');

        const createRes = await fetch(`${baseUrl}/api/products`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${adminToken}` },
            body: createForm
        });
        const createBody = await createRes.json();
        assert.equal(createRes.status, 201);
        assert.equal(createBody.product.id, 'RING-01');
        assert.equal(createBody.product.isEditorial, true);
        assert.equal(createBody.product.editorialTag, 'Atelier Spotlight');
        assert.equal(createBody.product.priceINR, 245000);
        assert.equal(createBody.product.stockQuantity, 3);

        const updateForm = new FormData();
        updateForm.append('isEditorial', 'false');

        const updateRes = await fetch(`${baseUrl}/api/products/RING-01`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${adminToken}` },
            body: updateForm
        });
        const updateBody = await updateRes.json();
        assert.equal(updateRes.status, 200);
        assert.equal(updateBody.product.isEditorial, false);
        assert.equal(updateBody.product.isEditorialChoice, false);
    });

    it('3. Updates isEditorial via JSON PUT /api/products/:id and rejects invalid boolean values', async () => {
        await fetch(`${baseUrl}/api/products`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify(baseProductPayload({ isEditorial: false }))
        });

        const toggleOnRes = await fetch(`${baseUrl}/api/products/NECK-01`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify({ isEditorial: true, editorialTag: 'Home Feature' })
        });
        const toggleOnBody = await toggleOnRes.json();
        assert.equal(toggleOnRes.status, 200);
        assert.equal(toggleOnBody.product.isEditorial, true);
        assert.equal(toggleOnBody.product.editorialTag, 'Home Feature');

        const invalidRes = await fetch(`${baseUrl}/api/products/NECK-01`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify({ isEditorial: 'yes-please' })
        });
        const invalidBody = await invalidRes.json();
        assert.equal(invalidRes.status, 400);
        assert.equal(invalidBody.success, false);
    });

    it('4. Filters GET /api/products?isEditorial=true cleanly (and gracefully returns empty when none marked)', async () => {
        // Initially no editorial products exist
        const emptyRes = await fetch(`${baseUrl}/api/products?isEditorial=true`);
        const emptyBody = await emptyRes.json();
        assert.equal(emptyRes.status, 200);
        assert.equal(emptyBody.success, true);
        assert.equal(emptyBody.products.length, 0);
        assert.equal(emptyBody.totalProducts, 0);

        // Seed 1 explicit editorial, 1 standard, 1 legacy editorial without explicit isEditorial, 1 inactive editorial
        productStore.set('NECK-01', {
            _id: '6b12985ad1c5ea2e31380301',
            id: 'NECK-01',
            title: 'Explicit Editorial Necklace',
            category: 'Necklaces',
            priceINR: 150000,
            image: 'https://example.com/1.jpg',
            description: 'Featured editorial necklace.',
            stockQuantity: 2,
            isEditorial: true,
            editorialTag: "Editor's Pick",
            isActive: true
        });
        productStore.set('RING-01', {
            _id: '6b12985ad1c5ea2e31380302',
            id: 'RING-01',
            title: 'Standard Ring',
            category: 'Rings',
            priceINR: 55000,
            image: 'https://example.com/2.jpg',
            description: 'Non-editorial ring.',
            stockQuantity: 5,
            isEditorial: false,
            isEditorialChoice: false,
            isActive: true
        });
        productStore.set('EARR-01', {
            _id: '6b12985ad1c5ea2e31380303',
            id: 'EARR-01',
            title: 'Legacy Editorial Earrings',
            category: 'Earrings',
            priceINR: 95000,
            image: 'https://example.com/3.jpg',
            description: 'Legacy editorial choice piece.',
            stockQuantity: 0,
            isEditorialChoice: true,
            isActive: true
        });
        productStore.set('BRAC-01', {
            _id: '6b12985ad1c5ea2e31380304',
            id: 'BRAC-01',
            title: 'Vaulted Editorial Bracelet',
            category: 'Bracelets',
            priceINR: 120000,
            image: 'https://example.com/4.jpg',
            description: 'Inactive bracelet.',
            stockQuantity: 1,
            isEditorial: true,
            isActive: false
        });

        const editorialRes = await fetch(`${baseUrl}/api/products?isEditorial=true`);
        const editorialBody = await editorialRes.json();
        assert.equal(editorialRes.status, 200);
        assert.equal(editorialBody.totalProducts, 2);
        const editorialIds = editorialBody.products.map((p) => p.id).sort();
        assert.deepEqual(editorialIds, ['EARR-01', 'NECK-01']);

        // Out-of-stock editorial product still exposes accurate stock & inStock flags
        const earr = editorialBody.products.find((p) => p.id === 'EARR-01');
        assert.equal(earr.isEditorial, true);
        assert.equal(earr.stockQuantity, 0);
        assert.equal(earr.inStock, false);

        // Search combined with isEditorial=true works cleanly
        const searchEditorialRes = await fetch(`${baseUrl}/api/products?isEditorial=true&search=NECK-01`);
        const searchEditorialBody = await searchEditorialRes.json();
        assert.equal(searchEditorialRes.status, 200);
        assert.equal(searchEditorialBody.products.length, 1);
        assert.equal(searchEditorialBody.products[0].id, 'NECK-01');

        // Filtering isEditorial=false returns only standard active product
        const nonEditorialRes = await fetch(`${baseUrl}/api/products?isEditorial=false`);
        const nonEditorialBody = await nonEditorialRes.json();
        assert.equal(nonEditorialRes.status, 200);
        assert.deepEqual(nonEditorialBody.products.map((p) => p.id), ['RING-01']);
    });
});
