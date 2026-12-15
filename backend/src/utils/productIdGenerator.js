const mongoose = require('mongoose');
const Product = require('../models/product');
const Counter = require('../models/counter');

const DEFAULT_FALLBACK_PREFIX = 'PROD';
const MAX_ID_GENERATION_ATTEMPTS = 15;

// In-process per-prefix promise chain to serialize concurrent allocations on the same Node instance
const prefixLocks = new Map();

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const canQueryModel = (Model, methodName) => {
    if (!Model || typeof Model[methodName] !== 'function') return false;
    return mongoose.connection.readyState === 1 || Model[methodName] !== mongoose.Model[methodName];
};

/**
 * Maps a product category (or slug) to a standardized uppercase prefix.
 * Order matters: check earring before ring because "earring" contains "ring".
 */
function getCategoryPrefix(category) {
    const raw = typeof category === 'string' ? category.trim() : '';
    if (!raw) {
        return DEFAULT_FALLBACK_PREFIX;
    }

    const lower = raw.toLowerCase();

    if (/\bearrings?\b/.test(lower) || /\bear\b/.test(lower) || lower.includes('earring')) {
        return 'EARR';
    }
    if (/\bnecklaces?\b/.test(lower) || /\bneck\b/.test(lower) || lower.includes('necklace')) {
        return 'NECK';
    }
    if (
        /\bbracelets?\b/.test(lower) ||
        /\bbangles?\b/.test(lower) ||
        lower.includes('bracelet') ||
        lower.includes('bangle')
    ) {
        return 'BRAC';
    }
    if (
        /\bpendants?\b/.test(lower) ||
        /\bchains?\b/.test(lower) ||
        lower.includes('pendant') ||
        lower.includes('chain')
    ) {
        return 'CHAI';
    }
    if (/\brings?\b/.test(lower) || (lower.includes('ring') && !lower.includes('sterling'))) {
        return 'RING';
    }

    const alphaOnly = raw.replace(/[^a-zA-Z]/g, '').toUpperCase();
    if (!alphaOnly) {
        return DEFAULT_FALLBACK_PREFIX;
    }

    return alphaOnly.slice(0, 4).padEnd(4, 'X');
}

function formatSequentialProductId(prefix, sequenceNumber) {
    const safePrefix = String(prefix || DEFAULT_FALLBACK_PREFIX).toUpperCase();
    const num = Number.isInteger(sequenceNumber) && sequenceNumber > 0 ? sequenceNumber : 1;
    return `${safePrefix}-${String(num).padStart(2, '0')}`;
}

function buildPrefixRegex(prefix) {
    return new RegExp(`^${escapeRegExp(prefix)}-(\\d+)$`, 'i');
}

async function queryProductIdsByPrefix(ProductModel, prefixRegex) {
    if (!canQueryModel(ProductModel, 'find')) {
        return [];
    }

    const query = ProductModel.find({ id: prefixRegex });
    if (query && typeof query.select === 'function') {
        const selected = query.select('id');
        if (selected && typeof selected.lean === 'function') {
            return await selected.lean();
        }
        return await selected;
    }

    return await query;
}

/**
 * Scans existing products matching /^<PREFIX>-(\d+)$/i and returns the highest numeric suffix.
 */
async function findHighestExistingSequence(prefix, { ProductModel = Product } = {}) {
    const prefixRegex = buildPrefixRegex(prefix);
    const docs = await queryProductIdsByPrefix(ProductModel, prefixRegex);

    let maxSeq = 0;
    if (Array.isArray(docs)) {
        for (const doc of docs) {
            const idVal = doc && typeof doc.id === 'string' ? doc.id.trim() : '';
            const match = prefixRegex.exec(idVal);
            if (!match) continue;
            const num = Number.parseInt(match[1], 10);
            if (Number.isSafeInteger(num) && num > maxSeq) {
                maxSeq = num;
            }
        }
    }

    return maxSeq;
}

async function readCounterSequence(prefix, { CounterModel = Counter } = {}) {
    if (!canQueryModel(CounterModel, 'findById')) {
        return 0;
    }
    const query = CounterModel.findById(`product_${prefix}`);
    const doc = query && typeof query.lean === 'function' ? await query.lean() : await query;
    const seq = doc && Number.isSafeInteger(doc.seq) ? doc.seq : 0;
    return seq > 0 ? seq : 0;
}

async function incrementAtomicCounter(prefix, minBaseSeq, { CounterModel = Counter } = {}) {
    if (!canQueryModel(CounterModel, 'findOneAndUpdate')) {
        return null;
    }

    const counterId = `product_${prefix}`;
    if (minBaseSeq > 0) {
        try {
            await CounterModel.findOneAndUpdate(
                { _id: counterId },
                { $max: { seq: minBaseSeq } },
                { upsert: true, new: true }
            );
        } catch (err) {
            if (err && (err.code === 11000 || err.code === 11001)) {
                await CounterModel.findOneAndUpdate(
                    { _id: counterId },
                    { $max: { seq: minBaseSeq } },
                    { new: true }
                );
            } else {
                throw err;
            }
        }
    }

    const updated = await CounterModel.findOneAndUpdate(
        { _id: counterId },
        { $inc: { seq: 1 } },
        { upsert: true, new: true }
    );

    if (updated && Number.isSafeInteger(updated.seq) && updated.seq > 0) {
        return updated.seq;
    }
    return null;
}

function isDuplicateProductIdError(error) {
    if (!error) return false;
    const isDupCode = error.code === 11000 || error.code === 11001;
    const isDupMsg = /E11000|duplicate key/i.test(String(error.message || ''));
    if (!isDupCode && !isDupMsg) {
        return false;
    }
    if (error.keyPattern && typeof error.keyPattern === 'object' && !('id' in error.keyPattern)) {
        return false;
    }
    return true;
}

function withPrefixLock(prefix, task) {
    const prev = prefixLocks.get(prefix) || Promise.resolve();
    const run = prev.catch(() => undefined).then(task);
    const cleanup = run.then(
        () => undefined,
        () => undefined
    );
    prefixLocks.set(prefix, cleanup);
    cleanup.then(() => {
        if (prefixLocks.get(prefix) === cleanup) {
            prefixLocks.delete(prefix);
        }
    });
    return run;
}

/**
 * Computes the upcoming sequential Product ID for preview purposes without mutating counters.
 */
async function previewNextProductId(category, { ProductModel = Product, CounterModel = Counter } = {}) {
    const prefix = getCategoryPrefix(category);
    const [highestExisting, counterSeq] = await Promise.all([
        findHighestExistingSequence(prefix, { ProductModel }),
        readCounterSequence(prefix, { CounterModel })
    ]);
    const nextSeq = Math.max(highestExisting, counterSeq) + 1;

    return {
        category: typeof category === 'string' ? category.trim() : '',
        prefix,
        sequence: nextSeq,
        nextId: formatSequentialProductId(prefix, nextSeq)
    };
}

/**
 * Generates the next sequential Product ID for the given category.
 * Uses existing product scan + atomic MongoDB counter (when connected/mocked) and an optional floor sequence.
 */
async function generateNextProductId(
    category,
    { ProductModel = Product, CounterModel = Counter, minSequence = 0 } = {}
) {
    const prefix = getCategoryPrefix(category);
    const highestExisting = await findHighestExistingSequence(prefix, { ProductModel });
    const baseSeq = Math.max(highestExisting, minSequence);

    const atomicSeq = await incrementAtomicCounter(prefix, baseSeq, { CounterModel });
    const nextSeq = atomicSeq !== null ? Math.max(atomicSeq, baseSeq + 1) : baseSeq + 1;

    return {
        prefix,
        sequence: nextSeq,
        id: formatSequentialProductId(prefix, nextSeq)
    };
}

/**
 * Creates a product with an automatically assigned, race-safe sequential ID.
 * Retries automatically if a duplicate key error occurs on the generated ID.
 */
async function createProductWithGeneratedId(
    productData,
    { ProductModel = Product, CounterModel = Counter, maxAttempts = MAX_ID_GENERATION_ATTEMPTS } = {}
) {
    const categoryInput = productData.category || productData.categorySlug || '';
    const prefix = getCategoryPrefix(categoryInput);

    return withPrefixLock(prefix, async () => {
        let lastAttemptedSeq = 0;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            const generated = await generateNextProductId(categoryInput, {
                ProductModel,
                CounterModel,
                minSequence: lastAttemptedSeq
            });
            lastAttemptedSeq = generated.sequence;

            try {
                const payload = {
                    ...productData,
                    id: generated.id
                };
                return await ProductModel.create(payload);
            } catch (error) {
                if (isDuplicateProductIdError(error) && attempt < maxAttempts) {
                    continue;
                }
                throw error;
            }
        }

        const err = new Error('Unable to generate a unique product ID after multiple attempts');
        err.statusCode = 409;
        throw err;
    });
}

module.exports = {
    DEFAULT_FALLBACK_PREFIX,
    MAX_ID_GENERATION_ATTEMPTS,
    getCategoryPrefix,
    formatSequentialProductId,
    findHighestExistingSequence,
    previewNextProductId,
    generateNextProductId,
    createProductWithGeneratedId,
    isDuplicateProductIdError
};
